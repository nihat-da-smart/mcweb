// Dripstone (speleothems), coral, ice (icebergs, blue ice, spikes), bamboo and pale moss carpets.
import { f, sinT, cosT, clampedMapD } from '../num';
import { sampleInt, sampleFloat } from '../providers';
import type { RandomSource } from '../random';
import { FEATURES, Core, typeOf } from './core';
import { MIN_Y, DX, DY, DZ, HORIZONTAL, UP, DOWN, CLOCKWISE, COUNTER_CLOCKWISE, OPPOSITE, DIR_NAMES, WORLD_SURFACE, WORLD_SURFACE_WG } from './level';
import { shuffle } from './multiface';

const ceilF = (v: number) => Math.ceil(v);
/** IntProvider.getMinValue / getMaxValue */
function intMin(d: any): number { if (typeof d === 'number') return d; const t = d.type === undefined ? 'uniform' : typeOf(d); return t === 'constant' ? d.value : t === 'clamped' ? Math.max(d.min_inclusive, intMin(d.source)) : d.min_inclusive ?? d.min ?? 0; }
function intMax(d: any): number { if (typeof d === 'number') return d; const t = d.type === undefined ? 'uniform' : typeOf(d); return t === 'constant' ? d.value : t === 'clamped' ? Math.min(d.max_inclusive, intMax(d.source)) : d.max_inclusive ?? d.max ?? 0; }

// ---------------- speleothems
interface Spel { base: number; baseBlock: number; pointed: number; pointedBlock: number; repl: Uint8Array; }
function spel(D: Core, c: any): Spel {
  const base = D.state(c.base_block), pointed = D.state(c.pointed_block);
  return { base, baseBlock: D.blocks.stateBlock[base], pointed, pointedBlock: D.blocks.stateBlock[pointed], repl: D.blockSet(c.replaceable_blocks) };
}
const isBase = (D: Core, S: Spel, s: number) => D.blocks.stateBlock[s] === S.baseBlock || S.repl[s] === 1;
const waterBlock = (D: Core, s: number) => D.blocks.stateBlock[s] === D.blocks.stateBlock[D.L.WATER];
const emptyOrWater = (D: Core, s: number) => D.L.isAir(s) || waterBlock(D, s);
const emptyOrWaterOrLava = (D: Core, s: number) => D.L.isAir(s) || waterBlock(D, s) || D.blocks.stateBlock[s] === D.blocks.stateBlock[D.L.LAVA];
function placeBase(D: Core, S: Spel, x: number, y: number, z: number): boolean { if (!S.repl[D.L.get(x, y, z)]) return false; D.L.set(x, y, z, S.base); return true; }
/**
 * SpeleothemUtils.growSpeleothem: from the start along the tip direction, when the block behind is a base: base, middles,
 * frustum, tip (26.4: the transformer, such as set_attached, changes the first one)
 */
function grow(D: Core, S: Spel, x: number, y: number, z: number, tip: number, height: number, merged: boolean, transformer = 'none') {
  const L = D.L, b = D.blocks;
  if (!isBase(D, S, L.get(x, y - DY[tip], z))) return;
  for (let remaining = height; remaining > 0; remaining--) {
    const columnBase = remaining === height;
    const thickness = remaining === 2 ? 'frustum' : remaining === 1 ? (merged ? 'tip_merge' : 'tip') : columnBase ? 'base' : 'middle';
    let s = b.with(b.with(S.pointed, 'vertical_direction', DIR_NAMES[tip]), 'thickness', thickness);
    if (columnBase && transformer === 'set_attached') s = D.trySet(s, 'attached', 'true');
    if (b.stateBlock[s] === S.pointedBlock && b.hasProp(s, 'waterlogged')) s = b.with(s, 'waterlogged', String(L.isWaterAt(x, y, z)));
    L.set(x, y, z, s); y += DY[tip];
  }
}
FEATURES.speleothem = (D, c, r, x, y, z) => {
  const L = D.L, S = spel(D, c);
  const above = isBase(D, S, L.get(x, y + 1, z)), below = isBase(D, S, L.get(x, y - 1, z));
  let tip: number;
  if (above && below) tip = r.nextBoolean() ? DOWN : UP; else if (above) tip = DOWN; else if (below) tip = UP; else return false;
  const ry = y - DY[tip], spread = f(c.chance_of_directional_spread ?? 0.7), r2 = f(c.chance_of_spread_radius2 ?? 0.5), r3 = f(c.chance_of_spread_radius3 ?? 0.5);
  placeBase(D, S, x, ry, z);
  for (const d of HORIZONTAL) {
    if (r.nextFloat() > spread) continue;
    const x1 = x + DX[d], z1 = z + DZ[d]; placeBase(D, S, x1, ry, z1);
    if (r.nextFloat() > r2) continue;
    const d2 = r.nextIntB(6), x2 = x1 + DX[d2], y2 = ry + DY[d2], z2 = z1 + DZ[d2]; placeBase(D, S, x2, y2, z2);
    if (r.nextFloat() > r3) continue;
    const d3 = r.nextIntB(6); placeBase(D, S, x2 + DX[d3], y2 + DY[d3], z2 + DZ[d3]);
  }
  const height = r.nextFloat() < f(c.chance_of_taller_generation ?? 0.2) && emptyOrWater(D, L.get(x, y + DY[tip], z)) ? 2 : 1;
  grow(D, S, x, y, z, tip, height, false);
  return true;
};
const NONE = -100000;
/** Column.scan: [floor, ceiling] (NONE when open), or null when the start is not inside the column */
function scanColumn(D: Core, x: number, y: number, z: number, range: number, inside: (s: number) => boolean, edge: (s: number) => boolean): [number, number] | null {
  const L = D.L;
  if (!inside(L.get(x, y, z))) return null;
  const dir = (step: number) => { let yy = y; for (let i = 1; i < range && inside(L.get(x, yy, z)); i++) yy += step; return edge(L.get(x, yy, z)) ? yy : NONE; };
  const ceiling = dir(1), floor = dir(-1);
  return [floor, ceiling];
}
const clampedMapF = (v: number, a: number, b: number, c: number, d: number) => { const t = f(f(v - a) / f(b - a)); return t < 0 ? c : t > 1 ? d : f(c + f(t * f(d - c))); };
FEATURES.speleothem_cluster = (D, c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, S = spel(D, c);
  if (!emptyOrWater(D, L.get(ox, oy, oz))) return false;
  const clusterHeight = sampleInt(c.height, r), wetness = sampleFloat(c.wetness, r), density = sampleFloat(c.density, r), xRadius = sampleInt(c.radius, r), zRadius = sampleInt(c.radius, r);
  const range: number = c.floor_to_ceiling_search_range, maxDiff: number = c.max_stalagmite_stalactite_height_diff, deviation: number = c.height_deviation, thick = c.speleothem_block_layer_thickness;
  const chanceAtMax = f(c.chance_of_speleothem_at_max_distance_from_center), edgeDist: number = c.max_distance_from_edge_affecting_chance_of_speleothem, centerDist: number = c.max_distance_from_center_affecting_height_bias;
  // (26.4) PlacementOptions: floor, ceiling or both, the transformer of the base, and whether water counts as room
  const po = c.placement_options ?? {}, mode: string = po.placement_mode ?? 'floor_and_ceiling', transformer: string = po.base_block_transformer ?? 'none', allowWater = po.allow_water_placement ?? true;
  const canPlace = (s: number) => (allowWater ? emptyOrWater(D, s) : L.isAir(s));
  const baseStone = D.tag('base_stone_overworld'), lavaB = b.stateBlock[L.LAVA];
  const adjacentOk = (x: number, y: number, z: number) => { const s = L.get(x, y, z); return baseStone[s] === 1 || L.isWater(s); };
  const canPool = (x: number, y: number, z: number) => {
    const s = L.get(x, y, z);
    if (waterBlock(D, s) || b.stateBlock[s] === S.baseBlock || b.stateBlock[s] === S.pointedBlock) return false;
    if (L.isWater(L.get(x, y + 1, z))) return false;
    for (const d of HORIZONTAL) if (!adjacentOk(x + DX[d], y, z + DZ[d])) return false;
    return adjacentOk(x, y - 1, z);
  };
  const replaceWithBase = (x: number, y: number, z: number, n: number, step: number) => { for (let i = 0; i < n; i++) { if (!placeBase(D, S, x, y, z)) return; y += step; } };
  const spelHeight = (dx: number, dz: number, maxHeight: number): number => {
    if (r.nextFloat() > density) return 0;
    const mean = f(clampedMapD(Math.abs(dx) + Math.abs(dz), 0.0, centerDist, maxHeight / 2.0, 0.0));
    const v = f(mean + f(f(r.nextGaussian()) * deviation));
    return Math.trunc(v < 0 ? 0 : Math.min(v, maxHeight));
  };
  // getAvailableSpeleothemHeight: how far from the start there is room, up to what is wanted
  const available = (x: number, y: number, z: number, step: number, want: number) => { let n = 0; while (n < want && canPlace(L.get(x, y, z))) { n++; y += step; } return n; };
  const isLava = (x: number, y: number, z: number) => b.stateBlock[L.get(x, y, z)] === lavaB;
  for (let dx = -xRadius; dx <= xRadius; dx++) for (let dz = -zRadius; dz <= zRadius; dz++) {
    const chance = clampedMapF(Math.min(xRadius - Math.abs(dx), zRadius - Math.abs(dz)), 0.0, edgeDist, chanceAtMax, 1.0), x = ox + dx, z = oz + dz;
    const col = scanColumn(D, x, oy, z, range, canPlace, (s) => !emptyOrWater(D, s));
    if (!col) continue;
    // filterPlacementColumn: what the placement mode leaves of it
    const scannedHeight = col[0] !== NONE && col[1] !== NONE ? col[1] - col[0] - 1 : -1;
    const ceiling = mode !== 'floor_only' ? col[1] : NONE; let floor = mode !== 'ceiling_only' ? col[0] : NONE;
    if (ceiling === NONE && floor === NONE) continue;
    const maxForColumn = mode !== 'floor_and_ceiling' && scannedHeight >= 0 ? Math.min(clusterHeight, scannedHeight) : clusterHeight;
    const wantPool = r.nextFloat() < wetness;
    if (wantPool && floor !== NONE && canPool(x, floor, z)) { L.set(x, floor, z, L.WATER); floor = floor - 1; }
    const wantStalactite = r.nextDouble() < chance; let stalactite = 0;
    if (ceiling !== NONE && wantStalactite && !isLava(x, ceiling, z)) {
      replaceWithBase(x, ceiling, z, sampleInt(thick, r), 1);
      stalactite = spelHeight(dx, dz, mode === 'floor_and_ceiling' && floor !== NONE ? Math.min(clusterHeight, ceiling - floor) : maxForColumn);
    }
    const wantStalagmite = r.nextDouble() < chance; let stalagmite = 0;
    if (floor !== NONE && wantStalagmite && !isLava(x, floor, z)) {
      replaceWithBase(x, floor, z, sampleInt(thick, r), -1);
      if (ceiling !== NONE) stalagmite = Math.max(0, stalactite + r.nextIntB(2 * maxDiff + 1) - maxDiff);
      else stalagmite = spelHeight(dx, dz, maxForColumn);
    }
    let aTite = stalactite, aMite = stalagmite;
    if (ceiling !== NONE && floor !== NONE && ceiling - stalactite <= floor + stalagmite) {
      const lowest = Math.max(ceiling - stalactite, floor + 1), highest = Math.min(floor + stalagmite, ceiling - 1);
      const bottom = r.nextIntB(highest + 1 - lowest + 1) + lowest;
      aTite = ceiling - bottom; aMite = bottom - 1 - floor;
    }
    if (ceiling !== NONE) aTite = available(x, ceiling - 1, z, -1, aTite);
    if (floor !== NONE) aMite = available(x, floor + 1, z, 1, aMite);
    const merge = r.nextBoolean() && aTite > 0 && aMite > 0 && ceiling !== NONE && floor !== NONE && aTite + aMite === ceiling - floor - 1;
    if (ceiling !== NONE) grow(D, S, x, ceiling - 1, z, DOWN, aTite, merge, transformer);
    if (floor !== NONE) grow(D, S, x, floor + 1, z, UP, aMite, merge, transformer);
  }
  return true;
};
/** SpeleothemUtils.getSpeleothemHeight */
function dripHeight(dist: number, radius: number, scale: number, bluntness: number): number {
  if (dist < bluntness) dist = bluntness;
  const rr = (dist / radius) * 0.384, p1 = 0.75 * Math.pow(rr, f(1.3333334)), p2 = Math.pow(rr, f(0.6666667)), p3 = f(0.33333334) * Math.log(rr);
  let h = scale * (p1 - p2 - p3); h = Math.max(h, 0.0);
  return (h / 0.384) * radius;
}
/** LargeSpeleothemFeature (26.4: large dripstone made of any base block, such as packed ice for large icicles) */
FEATURES.large_speleothem = (D, c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, repl = D.blockSet(c.replaceable_blocks), drip = (() => { const bk = b.stateBlock[D.state(c.base_block)]; return b.base[bk] + b.defOff[bk]; })(), dripB = b.stateBlock[drip], lavaB = b.stateBlock[L.LAVA], baseStone = D.tag('base_stone_overworld');
  if (!emptyOrWater(D, L.get(ox, oy, oz))) return false;
  const col = scanColumn(D, ox, oy, oz, c.floor_to_ceiling_search_range ?? 30, (s) => emptyOrWater(D, s), (s) => b.stateBlock[s] === dripB || repl[s] === 1 || b.stateBlock[s] === lavaB);
  if (!col || col[0] === NONE || col[1] === NONE) return false;
  const floor = col[0], ceiling = col[1], height = ceiling - floor - 1;
  if (height < 4) return false;
  const maxR = Math.trunc(f(height * f(c.max_column_radius_to_cave_height_ratio))), lo = intMin(c.column_radius), hi = intMax(c.column_radius);
  const maxColumnRadius = Math.min(Math.max(maxR, lo), hi), radius0 = r.nextIntB(maxColumnRadius - lo + 1) + lo;
  interface Drip { x: number; y: number; z: number; up: boolean; radius: number; bluntness: number; scale: number; }
  const make = (y: number, up: boolean, blunt: any): Drip => { const bl = sampleFloat(blunt, r), sc = sampleFloat(c.height_scale, r); return { x: ox, y, z: oz, up, radius: radius0, bluntness: bl, scale: sc }; };
  const tite = make(ceiling - 1, false, c.stalactite_bluntness), mite = make(floor + 1, true, c.stalagmite_bluntness);
  let wind: { x: number; z: number; max: number } | null = null;
  const suitable = (d: Drip) => d.radius >= c.min_radius_for_wind && d.bluntness >= f(c.min_bluntness_for_wind);
  if (suitable(tite) && suitable(mite)) {
    const speed = sampleFloat(c.wind_speed, r), dir = f(f(r.nextFloat() * f(Math.PI)));
    wind = { x: f(cosT(dir) * speed), z: f(sinT(dir) * speed), max: 16 - radius0 };
  }
  const off = (x: number, y: number, z: number): [number, number] => {
    if (!wind) return [x, z];
    const dy = oy - y, dx = Math.min(Math.max(Math.floor(wind.x * dy), -wind.max), wind.max), dz = Math.min(Math.max(Math.floor(wind.z * dy), -wind.max), wind.max);
    return [x + dx, z + dz];
  };
  const hAt = (d: Drip, rad: number) => Math.trunc(dripHeight(rad, d.radius, d.scale, d.bluntness));
  const embedded = (x: number, y: number, z: number, rad: number): boolean => {
    if (emptyOrWaterOrLava(D, L.get(x, y, z))) return false;
    const inc = f(6.0 / rad), twoPi = f(Math.PI * 2);
    for (let a = 0; a < twoPi; a = f(a + inc)) { const dx = Math.trunc(f(cosT(a) * rad)), dz = Math.trunc(f(sinT(a) * rad)); if (emptyOrWaterOrLava(D, L.get(x + dx, y, z + dz))) return false; }
    return true;
  };
  const moveBack = (d: Drip): boolean => {
    while (d.radius > 1) {
      let ny = d.y; const tries = Math.min(10, hAt(d, 0));
      for (let i = 0; i < tries; i++) {
        if (b.stateBlock[L.get(d.x, ny, d.z)] === lavaB) return false;
        const [wx, wz] = off(d.x, ny, d.z);
        if (embedded(wx, ny, wz, d.radius)) { d.y = ny; return true; }
        ny += d.up ? -1 : 1;
      }
      d.radius = d.radius >> 1;
    }
    return false;
  };
  const place = (d: Drip) => {
    for (let dx = -d.radius; dx <= d.radius; dx++) for (let dz = -d.radius; dz <= d.radius; dz++) {
      const cur = f(Math.sqrt(dx * dx + dz * dz));
      if (cur > d.radius) continue;
      let h = hAt(d, cur);
      if (h <= 0) continue;
      if (r.nextFloat() < 0.2) h = Math.trunc(f(h * f(0.8 + f(r.nextFloat() * f(1.0 - f(0.8))))));
      const x = d.x + dx, z = d.z + dz; let y = d.y, out = false;
      const maxY = d.up ? L.height(WORLD_SURFACE_WG, x, z) : 2147483647;
      for (let i = 0; i < h && y < maxY; i++) {
        const [wx, wz] = off(x, y, z), s = L.get(wx, y, wz);
        if (emptyOrWaterOrLava(D, s)) { out = true; L.set(wx, y, wz, drip); }
        else if (out && baseStone[s]) break;
        y += d.up ? 1 : -1;
      }
    }
  };
  const a = moveBack(tite), m = moveBack(mite);
  if (a) place(tite);
  if (m) place(mite);
  return true;
};

// ---------------- coral
FEATURES.coral_tree = (D, c, r, ox, oy, oz) => {
  const p = D.placed(c.feature); let x = ox, y = oy, z = oz;
  const trunk = r.nextIntB(3) + 1;
  for (let i = 0; i < trunk; i++) { if (!D.place(p, r, x, y, z)) return true; y++; }
  const tx = x, ty = y, tz = z, n = r.nextIntB(3) + 2, dirs = HORIZONTAL.slice(); shuffle(dirs, r);
  for (const d of dirs.slice(0, n)) {
    x = tx + DX[d]; y = ty; z = tz + DZ[d];
    const h = r.nextIntB(5) + 2; let seg = 0;
    for (let j = 0; j < h && D.place(p, r, x, y, z); j++) {
      seg++; y++;
      if (j === 0 || (seg >= 2 && r.nextFloat() < 0.25)) { x += DX[d]; z += DZ[d]; seg = 0; }
    }
  }
  return true;
};
FEATURES.coral_claw = (D, c, r, ox, oy, oz) => {
  const p = D.placed(c.feature);
  if (!D.place(p, r, ox, oy, oz)) return false;
  const claw = HORIZONTAL[r.nextIntB(4)], n = r.nextIntB(2) + 2, dirs = [claw, CLOCKWISE[claw], COUNTER_CLOCKWISE[claw]]; shuffle(dirs, r);
  for (const bd of dirs.slice(0, n)) {
    let x = ox, y = oy, z = oz;
    const side = r.nextIntB(2) + 1;
    x += DX[bd]; z += DZ[bd];
    let seg: number, inway: number;
    if (bd === claw) { seg = claw; inway = r.nextIntB(3) + 2; }
    else { y++; seg = [bd, UP][r.nextIntB(2)]; inway = r.nextIntB(3) + 3; }
    for (let i = 0; i < side && D.place(p, r, x, y, z); i++) { x += DX[seg]; y += DY[seg]; z += DZ[seg]; }
    x -= DX[seg]; y -= DY[seg]; z -= DZ[seg]; y++;
    for (let i = 0; i < inway; i++) {
      x += DX[claw]; z += DZ[claw];
      if (!D.place(p, r, x, y, z)) break;
      if (r.nextFloat() < 0.25) y++;
    }
  }
  return true;
};

// ---------------- ice
FEATURES.blue_ice = (D, _c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, sb = b.stateBlock, water = sb[L.WATER], packed = b.block('packed_ice'), blue = D.id('blue_ice'), blueB = sb[blue], ice = b.block('ice');
  if (oy > D.genY.seaLevel - 1) return false;
  if (sb[L.get(ox, oy, oz)] !== water && sb[L.get(ox, oy - 1, oz)] !== water) return false;
  let found = false;
  for (let d = 1; d < 6; d++) if (sb[L.get(ox + DX[d], oy + DY[d], oz + DZ[d])] === packed) { found = true; break; }
  if (!found) return false;
  L.set(ox, oy, oz, blue);
  for (let i = 0; i < 200; i++) {
    const yOff = r.nextIntB(5) - r.nextIntB(6); let xz = 3;
    if (yOff < 2) xz += Math.trunc(yOff / 2);
    if (xz < 1) continue;
    const x = ox + r.nextIntB(xz) - r.nextIntB(xz), y = oy + yOff, z = oz + r.nextIntB(xz) - r.nextIntB(xz), s = L.get(x, y, z), k = sb[s];
    if (!(L.isAir(s) || k === water || k === packed || k === ice)) continue;
    for (let d = 0; d < 6; d++) if (sb[L.get(x + DX[d], y + DY[d], z + DZ[d])] === blueB) { L.set(x, y, z, blue); break; }
  }
  return true;
};
FEATURES.spike = (D, c, r, ox, oy, oz) => {
  const L = D.L, state = D.state(c.state), on = D.pred(c.can_place_on), repl = D.pred(c.can_replace);
  while (L.isEmpty(ox, oy, oz) && oy > L.minY + 2) oy--;
  if (!on(ox, oy, oz)) return false;
  oy += r.nextIntB(4);
  const height = r.nextIntB(4) + 7, width = Math.trunc(height / 4) + r.nextIntB(2);
  if (width > 1 && r.nextIntB(60) === 0) oy += 10 + r.nextIntB(30);
  const put = (x: number, y: number, z: number) => { if (L.isAir(L.get(x, y, z)) || repl(x, y, z)) L.set(x, y, z, state); };
  for (let yOff = 0; yOff < height; yOff++) {
    const scale = f(f(1.0 - f(yOff / height)) * width), nw = ceilF(scale);
    for (let xo = -nw; xo <= nw; xo++) {
      const dx = f(Math.abs(xo) - 0.25);
      for (let zo = -nw; zo <= nw; zo++) {
        const dz = f(Math.abs(zo) - 0.25);
        if (!((xo === 0 && zo === 0) || !(f(f(dx * dx) + f(dz * dz)) > f(scale * scale)))) continue;
        if (!((xo !== -nw && xo !== nw && zo !== -nw && zo !== nw) || !(r.nextFloat() > 0.75))) continue;
        put(ox + xo, oy + yOff, oz + zo);
        if (yOff !== 0 && nw > 1) put(ox + xo, oy - yOff, oz + zo);
      }
    }
  }
  const pw = Math.min(Math.max(width - 1, 0), 1);
  for (let xo = -pw; xo <= pw; xo++) for (let zo = -pw; zo <= pw; zo++) {
    let y = oy - 1, run = 50;
    if (Math.abs(xo) === 1 && Math.abs(zo) === 1) run = r.nextIntB(5);
    while (y > 50) {
      const s = L.get(ox + xo, y, oz + zo);
      if (!L.isAir(s) && !repl(ox + xo, y, oz + zo) && s !== state) break;
      L.set(ox + xo, y, oz + zo, state); y--;
      if (--run <= 0) { y -= r.nextIntB(5) + 1; run = r.nextIntB(5); }
    }
  }
  return true;
};
FEATURES.iceberg = (D, c, r, ox0, _oy, oz0) => {
  const L = D.L, b = D.blocks, sb = b.stateBlock, main = D.state(c.state), oy = D.genY.seaLevel, ox = ox0, oz = oz0;
  const snowBlock = D.id('snow_block'), snowB = sb[snowBlock], packedB = b.block('packed_ice'), blueB = b.block('blue_ice'), iceB = b.block('ice'), waterB = sb[L.WATER], snowLayerB = b.block('snow');
  const isIce = (s: number) => { const k = sb[s]; return k === packedB || k === snowB || k === blueB; };
  const snowOnTop = r.nextDouble() > 0.7, angle = r.nextDouble() * 2.0 * Math.PI, ellipseA = 11 - r.nextIntB(5), ellipseC = 3 + r.nextIntB(3), isEllipse = r.nextDouble() > 0.7;
  let over = isEllipse ? r.nextIntB(6) + 6 : r.nextIntB(15) + 3;
  if (!isEllipse && r.nextDouble() > 0.9) over += r.nextIntB(19) + 7;
  const under = Math.min(over + r.nextIntB(11), 18), width = Math.min(over + r.nextIntB(7) - r.nextIntB(5), 11), a = isEllipse ? ellipseA : 11;
  const radiusRound = (yOff: number, height: number, w: number): number => {
    const k = f(3.5 - r.nextFloat()); let scale = f(f(1.0 - f(f(Math.pow(yOff, 2.0)) / f(height * k))) * w);
    if (height > 15 + r.nextIntB(5)) { const t = yOff < 3 + r.nextIntB(6) ? Math.trunc(yOff / 2) : yOff; scale = f(f(1.0 - f(t / f(f(height * k) * f(0.4)))) * w); }
    return ceilF(f(scale / 2.0));
  };
  const radiusEllipse = (yOff: number, height: number, w: number) => ceilF(f(f(f(1.0 - f(f(Math.pow(yOff, 2.0)) / f(height * 1.0))) * w) / 2.0));
  const radiusSteep = (yOff: number, height: number, w: number) => { const k = f(1.0 + f(r.nextFloat() / 2.0)); return ceilF(f(f(f(1.0 - f(yOff / f(height * k))) * w) / 2.0)); };
  const distEllipse = (xo: number, zo: number, cx: number, cz: number, aa: number, cc: number, ang: number) =>
    Math.pow(((xo - cx) * Math.cos(ang) - (zo - cz) * Math.sin(ang)) / aa, 2.0) + Math.pow(((xo - cx) * Math.sin(ang) + (zo - cz) * Math.cos(ang)) / cc, 2.0) - 1.0;
  const setIce = (x: number, y: number, z: number, hDiff: number, height: number) => {
    const s = L.get(x, y, z), k = sb[s];
    if (!(L.isAir(s) || k === snowB || k === iceB || k === waterB)) return;
    const randomness = !isEllipse || r.nextDouble() > 0.05, divisor = isEllipse ? 3 : 2;
    if (snowOnTop && k !== waterB && hDiff <= r.nextIntB(Math.max(1, Math.trunc(height / divisor))) + height * 0.6 && randomness) L.set(x, y, z, snowBlock);
    else L.set(x, y, z, main);
  };
  const genBlock = (height: number, xo: number, yOff: number, zo: number, radius: number, aa: number) => {
    let dist: number;
    if (isEllipse) { let cc = ellipseC; if (yOff > 0 && height - yOff <= 3) cc -= 4 - (height - yOff); dist = distEllipse(xo, zo, 0, 0, aa, cc, angle); }
    else { const rf = r.nextFloat(), off = f(f(10.0 * (rf < f(0.2) ? f(0.2) : Math.min(rf, f(0.8)))) / radius); dist = off + Math.pow(xo, 2.0) + Math.pow(zo, 2.0) - Math.pow(radius, 2.0); }
    if (!(dist < 0.0)) return;
    const compare = isEllipse ? -0.5 : -6 - r.nextIntB(3);
    if (dist > compare && r.nextDouble() > 0.9) return;
    setIce(ox + xo, oy + yOff, oz + zo, height - yOff, height);
  };
  for (let xo = -a; xo < a; xo++) for (let zo = -a; zo < a; zo++) for (let yOff = 0; yOff < over; yOff++) {
    const radius = isEllipse ? radiusEllipse(yOff, over, width) : radiusRound(yOff, over, width);
    if (isEllipse || xo < radius) genBlock(over, xo, yOff, zo, radius, a);
  }
  { // smooth
    const sa = isEllipse ? ellipseA : Math.trunc(width / 2);
    for (let x = -sa; x <= sa; x++) for (let z = -sa; z <= sa; z++) for (let yOff = 0; yOff <= over; yOff++) {
      const px = ox + x, py = oy + yOff, pz = oz + z, s = L.get(px, py, pz);
      if (!(isIce(s) || sb[s] === snowLayerB)) continue;
      if (L.isAir(L.get(px, py - 1, pz))) { L.set(px, py, pz, 0); L.set(px, py + 1, pz, 0); }
      else if (isIce(s)) {
        let n = 0;
        if (!isIce(L.get(px - 1, py, pz))) n++; if (!isIce(L.get(px + 1, py, pz))) n++; if (!isIce(L.get(px, py, pz - 1))) n++; if (!isIce(L.get(px, py, pz + 1))) n++;
        if (n >= 3) L.set(px, py, pz, 0);
      }
    }
  }
  for (let xo = -a; xo < a; xo++) for (let zo = -a; zo < a; zo++) for (let yOff = -1; yOff > -under; yOff--) {
    const newA = isEllipse ? ceilF(f(a * f(1.0 - f(f(Math.pow(yOff, 2.0)) / f(under * 8.0))))) : a;
    const radius = radiusSteep(-yOff, under, width);
    if (xo < radius) genBlock(under, xo, yOff, zo, radius, newA);
  }
  const cut = isEllipse ? r.nextDouble() > 0.1 : r.nextDouble() > 0.7;
  if (cut) {
    const sx = r.nextBoolean() ? -1 : 1, sz = r.nextBoolean() ? -1 : 1, half = Math.trunc(width / 2);
    let xOff = r.nextIntB(Math.max(half - 2, 1));
    if (r.nextBoolean()) xOff = half + 1 - r.nextIntB(Math.max(width - half - 1, 1));
    let zOff = r.nextIntB(Math.max(half - 2, 1));
    if (r.nextBoolean()) zOff = half + 1 - r.nextIntB(Math.max(width - half - 1, 1));
    if (isEllipse) xOff = zOff = r.nextIntB(Math.max(ellipseA - 5, 1));
    const lx = sx * xOff, lz = sz * zOff, ang = isEllipse ? angle + Math.PI / 2 : r.nextDouble() * 2.0 * Math.PI;
    const carve = (radius: number, yOff: number, underWater: boolean) => {
      const ca = radius + 1 + Math.trunc(ellipseA / 3), cc = Math.min(radius - 3, 3) + Math.trunc(ellipseC / 2) - 1;
      for (let xo = -ca; xo < ca; xo++) for (let zo = -ca; zo < ca; zo++) {
        if (!(distEllipse(xo, zo, lx, lz, ca, cc, ang) < 0.0)) continue;
        const px = ox + xo, py = oy + yOff, pz = oz + zo, s = L.get(px, py, pz);
        if (!(isIce(s) || sb[s] === snowB)) continue;
        if (underWater) L.set(px, py, pz, L.WATER);
        else { L.set(px, py, pz, 0); if (sb[L.get(px, py + 1, pz)] === snowLayerB) L.set(px, py + 1, pz, 0); }
      }
    };
    for (let yOff = 0; yOff < over - 3; yOff++) carve(radiusRound(yOff, over, width), yOff, false);
    for (let yOff = -1; yOff > -over + r.nextIntB(5); yOff--) carve(radiusSteep(-yOff, over, width), yOff, true);
  }
  return true;
};

// ---------------- bamboo
FEATURES.bamboo = (D, c, r, ox, oy, oz) => {
  const L = D.L, trunk = D.id('bamboo', { age: '1', leaves: 'none', stage: '0' });
  if (!L.isEmpty(ox, oy, oz)) return false;
  if (D.rules.canSurvive(D.id('bamboo'), ox, oy, oz, L)) {
    const height = r.nextIntB(12) + 5;
    if (r.nextFloat() < f(c.probability)) {
      const rad = r.nextIntB(4) + 1, tag = D.tag('beneath_bamboo_podzol_replaceable'), podzol = D.id('podzol');
      for (let x = ox - rad; x <= ox + rad; x++) for (let z = oz - rad; z <= oz + rad; z++) {
        const xd = x - ox, zd = z - oz;
        if (xd * xd + zd * zd > rad * rad) continue;
        const y = L.height(WORLD_SURFACE, x, z) - 1;
        if (tag[L.get(x, y, z)]) L.set(x, y, z, podzol);
      }
    }
    let y = oy;
    for (let i = 0; i < height && L.isEmpty(ox, y, oz); i++) { L.set(ox, y, oz, trunk); y++; }
    if (y - oy >= 3) {
      L.set(ox, y, oz, D.id('bamboo', { age: '1', leaves: 'large', stage: '1' }));
      L.set(ox, y - 1, oz, D.id('bamboo', { age: '1', leaves: 'large', stage: '0' }));
      L.set(ox, y - 2, oz, D.id('bamboo', { age: '1', leaves: 'small', stage: '0' }));
    }
  }
  return true;
};

// ---------------- pale moss carpet (MossyCarpetBlock.placeAt)
const carpetState = (D: Core, s: number, x: number, y: number, z: number, createSides: boolean) => D.shapes.mossyCarpetState(s, x, y, z, D.L, createSides);
(Core.prototype as any).placeMossyCarpet = function (this: Core, x: number, y: number, z: number) {
  const D = this, L = D.L, b = D.blocks, simple = b.id('pale_moss_carpet'), carpet = b.stateBlock[simple], random: RandomSource = L.random;
  const adjusted = carpetState(D, simple, x, y, z, true);
  L.set(x, y, z, adjusted);
  const prev = L.get(x, y + 1, z), isCarpet = b.stateBlock[prev] === carpet;
  if (!((!isCarpet || b.get(prev, 'bottom') !== 'true') && (isCarpet || L.replaceable(prev)))) return;
  let top = carpetState(D, b.with(simple, 'bottom', 'false'), x, y + 1, z, true);
  for (const d of HORIZONTAL) if (b.get(top, DIR_NAMES[d]) !== 'none' && !random.nextBoolean()) top = b.with(top, DIR_NAMES[d], 'none');
  let faces = false; for (const d of HORIZONTAL) if (b.get(top, DIR_NAMES[d]) !== 'none') faces = true;
  if (!faces || top === prev) return;
  L.set(x, y + 1, z, top);
  L.set(x, y, z, carpetState(D, adjusted, x, y, z, true));
};
void OPPOSITE;

// ---------------- crevasses (26.4)
interface CrevasseColumn { x: number; y: number; z: number; orig: number; depth: number }
const PI_F = f(Math.PI), TWO_PI_F = f(Math.PI * 2);
/**
 * CrevasseFeature: two branches wander away from the origin along the ice surface, each marking columns of surface to cut
 * down into (narrower and shallower toward the ends). Columns cut off from the origin by a step of more than one block
 * are dropped, then each column is carved down, its bottom flooded up to the fill level, its open sides sealed with the
 * surface block it started as, and its top roofed over (brittle ice in vanilla).
 */
FEATURES.crevasse = (D, c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, fl = L.fluid;
  const carvable = D.pred(c.carvable_blocks), barrier = D.pred(c.acceptable_barrier), surfaceProv = D.prov(c.surface_block), fillProv = D.prov(c.fill_block);
  const maxWidth: number = c.max_width, branchLength = Math.trunc(c.max_length / 2), minFootprint: number = c.min_footprint;
  const cursorRange: number = c.cursor_surface_search_range, columnRange: number = c.column_surface_search_range;
  const twistiness = f(c.twistiness), tapering = f(c.tapering), turnFactor = f(c.turn_factor);
  const carveDepth = sampleInt(c.carve_depth, r);
  if (oy <= L.minY + carveDepth) return false;
  const yaw0 = f(r.nextFloat() * TWO_PI_F), fillDepth = sampleInt(c.fill_depth, r);
  const cols = new Map<number, CrevasseColumn>(), key = (x: number, z: number) => (x - ox + 1024) * 4096 + (z - oz + 1024);
  // findCarvableSurface: from half the range above, down to the first carvable block with air above it
  const surface = (x: number, cy: number, z: number, range: number): number => {
    const top = cy + Math.trunc(range / 2), minY = Math.max(L.minY, top - range);
    let aboveEmpty = L.isAir(L.get(x, top + 1, z));
    for (let y = top; y >= minY; y--) {
      if (carvable(x, y, z) && aboveEmpty) return y;
      aboveEmpty = L.isAir(L.get(x, y, z));
    }
    return NONE;
  };
  const appendBranch = (yawStart: number) => {
    let cx = ox, cz = oz, previousY = oy, yaw = yawStart, yawAcceleration = 0;
    for (let step = 0; step < branchLength; step++) {
      cx += Math.cos(yaw); cz += Math.sin(yaw);
      const turnDirection = f(r.nextGaussian()), turnMagnitude = r.nextFloat();
      yawAcceleration = f(f(yawAcceleration * 0.5) + f(f(turnDirection * turnMagnitude) * twistiness));
      yaw = f(yaw + f(yawAcceleration * turnFactor));
      const bx = Math.floor(cx), bz = Math.floor(cz), sy = surface(bx, previousY, bz, cursorRange);
      if (sy === NONE) continue;
      const taper = f(1 - f(f(step / branchLength) * tapering)), radius = Math.max(f(f(maxWidth * 0.5) * taper), 0.5), radiusSq = f(radius * radius);
      const maxDepth = Math.max(Math.trunc(f(carveDepth * taper)), 1), reach = Math.ceil(radius);
      for (let x = bx - reach; x <= bx + reach; x++) for (let z = bz - reach; z <= bz + reach; z++) {
        const dx = x - bx, dz = z - bz;
        if (dx * dx + dz * dz > radiusSq || cols.has(key(x, z))) continue;
        const csy = surface(x, sy, z, columnRange);
        if (csy === NONE) continue;
        let depth = 1;
        for (let ty = csy - 1; depth < maxDepth && carvable(x, ty, z); depth++) ty--;
        cols.set(key(x, z), { x, y: csy, z, orig: L.get(x, csy, z), depth: depth - 1 });
      }
      previousY = sy;
    }
  };
  for (let direction = 0; direction < 2; direction++) appendBranch(direction === 0 ? yaw0 : f(yaw0 + PI_F));
  // removeDisconnectedColumns: keep what the origin reaches through neighbours that have no steep step around them
  const steep = (col: CrevasseColumn) => { for (const d of HORIZONTAL) { const n = cols.get(key(col.x + DX[d], col.z + DZ[d])); if (n && Math.abs(col.y - n.y) > 1) return true; } return false; };
  const origin = cols.get(key(ox, oz));
  const kept: CrevasseColumn[] = [];
  if (origin && !steep(origin)) {
    const seen = new Set<number>([key(ox, oz)]); kept.push(origin);
    for (let i = 0; i < kept.length; i++) for (const d of HORIZONTAL) {
      const nx = kept[i].x + DX[d], nz = kept[i].z + DZ[d], k = key(nx, nz), n = cols.get(k);
      if (n && !seen.has(k) && !steep(n)) { kept.push(n); seen.add(k); }
    }
  }
  cols.clear(); for (const col of kept) cols.set(key(col.x, col.z), col);
  if (cols.size < minFootprint) return false;
  let lowest = Infinity; for (const col of kept) lowest = Math.min(lowest, col.y);
  const fillLevel = Math.min(oy - fillDepth, lowest - 1), airBlock = b.stateBlock[0];
  const exposesLiquid = (x: number, y: number, z: number) => { for (const d of HORIZONTAL) if ((fl[L.get(x + DX[d], y, z + DZ[d])] & 3) !== 0) return true; return false; };
  kept.sort((p, q) => (p.x - q.x) || (p.z - q.z));
  for (const col of kept) {
    const bottom = col.y - col.depth; let carved = false;
    for (let y = col.y; y >= bottom; y--) {
      const fill = fillProv(r, col.x, y, col.z), shouldFill = fill >= 0 && y <= fillLevel;
      if (!shouldFill && exposesLiquid(col.x, y, col.z)) break;
      const placementBlock = shouldFill ? b.stateBlock[fill] : airBlock;
      // sealExternalSides: a side that is not a barrier and not part of the crevasse at this height gets the surface block
      for (const d of HORIZONTAL) {
        const nx = col.x + DX[d], nz = col.z + DZ[d];
        if (barrier(nx, y, nz)) continue;
        const n = cols.get(key(nx, nz));
        if (n && y >= n.y - n.depth && y <= n.y) continue;
        if (b.stateBlock[L.get(nx, y, nz)] !== placementBlock) L.set(nx, y, nz, col.orig);
      }
      L.set(col.x, y, col.z, shouldFill ? fill : 0);
      // sealFilledBottom
      if (shouldFill && y === bottom && !barrier(col.x, y - 1, col.z) && b.stateBlock[L.get(col.x, y - 1, col.z)] !== placementBlock) L.set(col.x, y - 1, col.z, col.orig);
      carved = true;
    }
    if (carved) { const s = surfaceProv(r, col.x, col.y, col.z); if (s >= 0) L.set(col.x, col.y, col.z, s); }
  }
  return true;
};
