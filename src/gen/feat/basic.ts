// Simple features: ores, single blocks, selectors, disks, springs, columns, lakes, snow and ice.
import { F } from '../../shared/stateinfo';
import { f, lerpD, sinT, roundF } from '../num';
import { sampleInt } from '../providers';
import type { RandomSource } from '../random';
import { FEATURES, Core } from './core';
import { MIN_Y, DX, DY, DZ, DIR_ID, HORIZONTAL, OPPOSITE, OCEAN_FLOOR_WG, MOTION_BLOCKING, UP } from './level';

const PI_F = f(Math.PI);
FEATURES.no_op = () => true;
/** LayerConfiguration (FILL_LAYER, a superflat layer MOTION_BLOCKING does not count): the layer's state wherever it is air */
FEATURES.fill_layer = (D, c, _r, ox, _oy, oz) => {
  const L = D.L, y = L.minY + c.height, s = D.state(c.state);
  for (let dx = 0; dx < 16; dx++) for (let dz = 0; dz < 16; dz++) if (L.isAir(L.get(ox + dx, y, oz + dz))) L.set(ox + dx, y, oz + dz, s);
  return true;
};
/** VoidStartPlatformFeature: a stone square with a cobblestone middle three above the bottom, near the origin only */
FEATURES.void_start_platform = (D, _c, _r, ox, oy, oz) => {
  const L = D.L, cx = ox >> 4, cz = oz >> 4, py = oy + 3, stone = D.state('minecraft:stone'), cobble = D.state('minecraft:cobblestone');
  if (Math.max(Math.abs(cx), Math.abs(cz)) > 1) return true;
  for (let z = cz << 4; z <= (cz << 4) + 15; z++) for (let x = cx << 4; x <= (cx << 4) + 15; x++) {
    if (Math.max(Math.abs(8 - x), Math.abs(8 - z)) <= 16) L.set(x, py, z, x === 8 && z === 8 ? cobble : stone);
  }
  return true;
};

// ---------------- ores
/** AbstractOreFeature.checkAirExposure (after the target matched): some chance to skip the check, else no air around */
function checkAirExposure(D: Core, c: any, r: RandomSource, x: number, y: number, z: number): boolean {
  const discard = f(c.discard_chance_on_air_exposure ?? 0);
  if (discard <= 0) return true;
  if (discard < 1 && r.nextFloat() >= discard) return true;
  const L = D.L;
  for (let d = 0; d < 6; d++) if (L.isAir(L.get(x + DX[d], y + DY[d], z + DZ[d]))) return false;
  return true;
}
/**
 * OreFeature (26.4): spheres along a line, the ones inside another dropped, then each column of the grid filled once
 * over the span its spheres cover, bottom up. The first target that matches a block decides it (and the air check).
 */
FEATURES.ore = (D, c, r, ox, oy, oz) => {
  const L = D.L, size: number = c.size;
  const dir = f(r.nextFloat() * PI_F), spreadXY = f(size / 8.0), maxRadius = Math.ceil(f(f(f(f(size / 16.0) * 2.0) + 1.0) / 2.0));
  const x0 = ox + Math.sin(dir) * spreadXY, x1 = ox - Math.sin(dir) * spreadXY, z0 = oz + Math.cos(dir) * spreadXY, z1 = oz - Math.cos(dir) * spreadXY;
  const y0 = oy + r.nextIntB(3) - 2, y1 = oy + r.nextIntB(3) - 2;
  const cs = Math.ceil(spreadXY), xStart = ox - cs - maxRadius, yStart = oy - 2 - maxRadius, zStart = oz - cs - maxRadius, sizeXZ = 2 * (cs + maxRadius);
  // LevelReader.anyHeightMatches(OCEAN_FLOOR_WG over the grid, yStart and up)
  let ok = false;
  probe: for (let xp = xStart; xp <= xStart + sizeXZ - 1; xp++) for (let zp = zStart; zp <= zStart + sizeXZ - 1; zp++) if (L.height(OCEAN_FLOOR_WG, xp, zp) >= yStart) { ok = true; break probe; }
  if (!ok) return false;
  const data = new Float64Array(size * 4);
  let maxR = 0;
  for (let i = 0; i < size; i++) {
    const step = f(i / size), ss = (r.nextDouble() * size) / 16.0;
    data[i * 4] = lerpD(step, x0, x1); data[i * 4 + 1] = lerpD(step, y0, y1); data[i * 4 + 2] = lerpD(step, z0, z1);
    const rad = (f(sinT(f(PI_F * step)) + 1.0) * ss + 1.0) / 2.0;
    data[i * 4 + 3] = rad; maxR = Math.max(maxR, rad);
  }
  // spheres a step apart along the line: one inside a later one goes, a later one inside goes
  const stepDist = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0) + (z1 - z0) * (z1 - z0)) / size;
  for (let i = 0; i < size - 1; i++) {
    if (data[i * 4 + 3] <= 0) continue;
    const radius = data[i * 4 + 3];
    for (let j = i + 1; j < size; j++) {
      const other = data[j * 4 + 3];
      if (other <= 0) continue;
      const dist = (j - i) * stepDist, dr = radius - other;
      if (dr * dr > dist * dist) {
        if (!(dr > 0)) { data[i * 4 + 3] = -1; break; }
        data[j * 4 + 3] = -1;
      }
      if (dist > maxR) break;
    }
  }
  // the span of each column of the grid that the spheres cover
  const lowY = L.minY, highY = L.topY - 1, gridMaxX = xStart + sizeXZ - 1, gridMaxZ = zStart + sizeXZ - 1;
  const colMin = new Int32Array(sizeXZ * sizeXZ).fill(2147483647), colMax = new Int32Array(sizeXZ * sizeXZ).fill(-2147483648);
  let tMinX = sizeXZ, tMaxX = -1, tMinZ = sizeXZ, tMaxZ = -1;
  for (let i = 0; i < size; i++) {
    const rad = data[i * 4 + 3];
    if (rad < 0) continue;
    const rSq = rad * rad, xx = data[i * 4], yy = data[i * 4 + 1], zz = data[i * 4 + 2];
    const xMin = Math.max(Math.floor(xx - rad), xStart), zMin = Math.max(Math.floor(zz - rad), zStart);
    const xMax = Math.min(Math.max(Math.floor(xx + rad), xMin), gridMaxX), zMax = Math.min(Math.max(Math.floor(zz + rad), zMin), gridMaxZ);
    tMinX = Math.min(tMinX, xMin - xStart); tMaxX = Math.max(tMaxX, xMax - xStart); tMinZ = Math.min(tMinZ, zMin - zStart); tMaxZ = Math.max(tMaxZ, zMax - zStart);
    for (let x = xMin; x <= xMax; x++) {
      const dx = x + 0.5 - xx, afterX = rSq - dx * dx;
      if (afterX <= 0) continue;
      const row = (x - xStart) * sizeXZ - zStart;
      for (let z = zMin; z <= zMax; z++) {
        const dz = z + 0.5 - zz, rem = afterX - dz * dz;
        if (rem <= 0) continue;
        const half = Math.sqrt(rem);
        const yLow = Math.max(Math.floor(yy - 0.5 - half) + 1, lowY), yHigh = Math.min(Math.ceil(yy - 0.5 + half) - 1, highY);
        if (yLow <= yHigh) { const k = row + z; colMin[k] = Math.min(colMin[k], yLow); colMax[k] = Math.max(colMax[k], yHigh); }
      }
    }
  }
  const targets: any[] = c.targets;
  let placed = 0;
  for (let gx = tMinX; gx <= tMaxX; gx++) {
    const x = xStart + gx, row = gx * sizeXZ;
    for (let gz = tMinZ; gz <= tMaxZ; gz++) {
      const k = row + gz, yMin = colMin[k];
      if (yMin === 2147483647) continue;
      const yMax = colMax[k], z = zStart + gz;
      // (WorldGenRegion.ensureCanWrite: inside the region being decorated)
      if (!L.inRegion(x, z)) continue;
      for (let y = yMin; y <= yMax; y++) {
        const s = L.get(x, y, z);
        for (const t of targets) {
          if (D.rule(t.target)(s, r, y)) {
            if (checkAirExposure(D, c, r, x, y, z)) { L.set(x, y, z, D.state(t.state), false); placed++; }
            break;
          }
        }
      }
    }
  }
  return placed > 0;
};
/** ScatteredOreFeature: random spots ever further out; the first target that matches decides (then the air check) */
FEATURES.scattered_ore = (D, c, r, ox, oy, oz) => {
  const L = D.L, tries = r.nextIntB(c.size + 1), targets: any[] = c.targets;
  for (let i = 0; i < tries; i++) {
    const m = Math.min(i, 7);
    const x = ox + roundF(f(f(r.nextFloat() - r.nextFloat()) * m)), y = oy + roundF(f(f(r.nextFloat() - r.nextFloat()) * m)), z = oz + roundF(f(f(r.nextFloat() - r.nextFloat()) * m));
    const s = L.get(x, y, z);
    for (const t of targets) {
      if (D.rule(t.target)(s, r, y)) { if (checkAirExposure(D, c, r, x, y, z)) L.set(x, y, z, D.state(t.state)); break; }
    }
  }
  return true;
};

// ---------------- single blocks and selectors
FEATURES.simple_block = (D, c, r, x, y, z) => {
  const L = D.L, s = D.prov(c.to_place)(r, x, y, z);
  if (s < 0) return false;
  if (!D.rules.canSurvive(s, x, y, z, L)) return false;
  if (D.isA(s, 'DoublePlantBlock')) {
    const above = L.get(x, y + 1, z);
    if (!L.isAir(above) && (D.info.fluid[s] !== D.info.fluid[above] || !L.replaceable(above))) return false;
    D.placeDoublePlant(s, x, y, z);
  } else if (D.isA(s, 'MossyCarpetBlock')) {
    const fn = (D as any).placeMossyCarpet as ((x: number, y: number, z: number) => void) | undefined;
    if (fn) fn.call(D, x, y, z); else L.set(x, y, z, s);
  } else L.set(x, y, z, s);
  if (c.schedule_tick) L.blockTick(x, y, z, 1);
  return true;
};
FEATURES.random_selector = (D, c, r, x, y, z) => {
  for (const e of c.features) if (r.nextFloat() < f(e.chance)) return D.place(D.placed(e.feature), r, x, y, z);
  return D.place(D.placed(c.default), r, x, y, z);
};
FEATURES.weighted_random_selector = (D, c, r, x, y, z) => {
  let total = 0; for (const e of c.features) total += e.weight ?? 1;
  if (total === 0) return false;
  let k = r.nextIntB(total);
  for (const e of c.features) { k -= e.weight ?? 1; if (k < 0) return D.place(D.placed(e.data), r, x, y, z); }
  return false;
};
FEATURES.simple_random_selector = (D, c, r, x, y, z) => { const list = [c.features].flat(); return D.place(D.placed(list[r.nextIntB(list.length)]), r, x, y, z); };
FEATURES.random_boolean_selector = (D, c, r, x, y, z) => D.place(D.placed(r.nextBoolean() ? c.feature_true : c.feature_false), r, x, y, z);
FEATURES.overlay = (D, c, r, x, y, z) => { let any = false; for (const e of [c.features].flat()) if (D.place(D.placed(e), r, x, y, z)) any = true; return any; };
FEATURES.sequence = (D, c, r, x, y, z) => { for (const e of [c.features].flat()) if (!D.place(D.placed(e), r, x, y, z)) return false; return true; };

// ---------------- disks, springs, columns
FEATURES.disk = (D, c, r, ox, oy, oz) => {
  const L = D.L, top = oy + c.half_height, bottom = oy - c.half_height - 1, rad = sampleInt(c.radius, r), target = D.pred(c.target), prov = D.prov(c.state_provider);
  let any = false;
  for (let z = oz - rad; z <= oz + rad; z++) for (let x = ox - rad; x <= ox + rad; x++) {
    const xd = x - ox, zd = z - oz;
    if (xd * xd + zd * zd > rad * rad) continue;
    let above = false;
    for (let y = top; y > bottom; y--) {
      if (target(x, y, z)) {
        const s = prov(r, x, y, z);
        if (s >= 0) { L.set(x, y, z, s); if (!above) L.markAbove(x, y, z); any = true; above = true; }
      } else above = false;
    }
  }
  return any;
};
FEATURES.spring_feature = (D, c, _r, x, y, z) => {
  const L = D.L, valid = D.blockSet(c.valid_blocks);
  if (!valid[L.get(x, y + 1, z)]) return false;
  if ((c.requires_block_below ?? true) && !valid[L.get(x, y - 1, z)]) return false;
  const cur = L.get(x, y, z);
  if (!L.isAir(cur) && !valid[cur]) return false;
  let rock = 0, hole = 0;
  const n = [L.get(x - 1, y, z), L.get(x + 1, y, z), L.get(x, y, z - 1), L.get(x, y, z + 1), L.get(x, y - 1, z)];
  for (const s of n) { if (valid[s]) rock++; if (L.isAir(s)) hole++; }
  if (rock !== (c.rock_count ?? 4) || hole !== (c.hole_count ?? 1)) return false;
  const fluidName = String(c.state.id ?? c.state.Name ?? c.state).replace('minecraft:', '').replace('flowing_', '');
  L.set(x, y, z, D.id(fluidName)); L.fluidTick(x, y, z, 0);
  return true;
};
FEATURES.block_column = (D, c, r, x, y, z) => {
  const L = D.L, layers: any[] = c.layers, n = layers.length, heights: number[] = [], dir = DIR_ID[c.direction], allowed = D.pred(c.allowed_placement), tip = !!c.prioritize_tip;
  let total = 0;
  for (let i = 0; i < n; i++) { heights.push(sampleInt(layers[i].height, r)); total += heights[i]; }
  if (total === 0) return false;
  let nx = x + DX[dir], ny = y + DY[dir], nz = z + DZ[dir];
  for (let i = 0; i < total; i++) {
    if (!allowed(nx, ny, nz)) {
      let remove = total - i;
      for (let k = tip ? 0 : n - 1; k !== (tip ? n : -1) && remove > 0; k += tip ? 1 : -1) { const t = Math.min(heights[k], remove); remove -= t; heights[k] -= t; }
      break;
    }
    nx += DX[dir]; ny += DY[dir]; nz += DZ[dir];
  }
  for (let i = 0; i < n; i++) {
    const prov = D.prov(layers[i].provider ?? layers[i].state);
    for (let k = 0; k < heights[i]; k++) { L.set(x, y, z, prov(r, x, y, z)); x += DX[dir]; y += DY[dir]; z += DZ[dir]; }
  }
  return true;
};

// ---------------- lakes, snow and ice, boulders, magma, piles
FEATURES.lake = (D, c, r, ox, oy, oz) => {
  const L = D.L;
  if (oy <= L.minY + 4) return false;
  ox -= 8; oy -= 4; oz -= 8;
  const grid = new Uint8Array(2048), spots = r.nextIntB(4) + 4;
  for (let i = 0; i < spots; i++) {
    const xr = r.nextDouble() * 6.0 + 3.0, yr = r.nextDouble() * 4.0 + 2.0, zr = r.nextDouble() * 6.0 + 3.0;
    const xp = r.nextDouble() * (16.0 - xr - 2.0) + 1.0 + xr / 2.0, yp = r.nextDouble() * (8.0 - yr - 4.0) + 2.0 + yr / 2.0, zp = r.nextDouble() * (16.0 - zr - 2.0) + 1.0 + zr / 2.0;
    for (let xx = 1; xx < 15; xx++) for (let zz = 1; zz < 15; zz++) for (let yy = 1; yy < 7; yy++) {
      const xd = (xx - xp) / (xr / 2.0), yd = (yy - yp) / (yr / 2.0), zd = (zz - zp) / (zr / 2.0);
      if (xd * xd + yd * yd + zd * zd < 1.0) grid[(xx * 16 + zz) * 8 + yy] = 1;
    }
  }
  const fluid = D.prov(c.fluid)(r, ox, oy, oz);
  const edge = (xx: number, zz: number, yy: number) => !grid[(xx * 16 + zz) * 8 + yy] && ((xx < 15 && grid[((xx + 1) * 16 + zz) * 8 + yy]) || (xx > 0 && grid[((xx - 1) * 16 + zz) * 8 + yy])
    || (zz < 15 && grid[(xx * 16 + zz + 1) * 8 + yy]) || (zz > 0 && grid[(xx * 16 + (zz - 1)) * 8 + yy]) || (yy < 7 && grid[(xx * 16 + zz) * 8 + yy + 1]) || (yy > 0 && grid[(xx * 16 + zz) * 8 + (yy - 1)]));
  const canPlace = D.pred(c.can_place_feature), canReplace = D.pred(c.can_replace_with_air_or_fluid), canBarrier = D.pred(c.can_replace_with_barrier);
  for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) for (let yy = 0; yy < 8; yy++) {
    if (!edge(xx, zz, yy)) continue;
    const s = L.get(ox + xx, oy + yy, oz + zz);
    if (yy >= 4 && L.liquid(s)) return false;
    if (yy < 4 && !L.solid(s) && s !== fluid) return false;
    if (!canPlace(ox + xx, oy + yy, oz + zz)) return false;
  }
  for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) for (let yy = 0; yy < 8; yy++) {
    if (!grid[(xx * 16 + zz) * 8 + yy]) continue;
    const x = ox + xx, y = oy + yy, z = oz + zz;
    if (!canReplace(x, y, z)) continue;
    if (yy >= 4) { L.set(x, y, z, L.CAVE_AIR); L.blockTick(x, y, z, 0); L.markAbove(x, y, z); } else L.set(x, y, z, fluid);
  }
  const barrier = D.prov(c.barrier)(r, ox, oy, oz);
  if (!L.isAir(barrier)) {
    for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) for (let yy = 0; yy < 8; yy++) {
      if (!edge(xx, zz, yy) || !(yy < 4 || r.nextIntB(2) !== 0)) continue;
      const x = ox + xx, y = oy + yy, z = oz + zz;
      if (L.solid(L.get(x, y, z)) && canBarrier(x, y, z)) { L.set(x, y, z, barrier); L.markAbove(x, y, z); }
    }
  }
  if (L.isWater(fluid)) {
    const ice = D.id('ice');
    for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) {
      const x = ox + xx, y = oy + 4, z = oz + zz;
      if (D.shouldFreeze(L.biome(x, y, z), x, y, z) && canReplace(x, y, z)) L.set(x, y, z, ice);
    }
  }
  return true;
};
FEATURES.freeze_top_layer = (D, _c, _r, ox, _oy, oz) => {
  const L = D.L, ice = D.id('ice'), snow = D.id('snow');
  for (let dx = 0; dx < 16; dx++) for (let dz = 0; dz < 16; dz++) {
    const x = ox + dx, z = oz + dz, y = L.height(MOTION_BLOCKING, x, z), biome = L.biome(x, y, z);
    if (D.shouldFreeze(biome, x, y - 1, z)) L.set(x, y - 1, z, ice);
    if (D.shouldSnow(biome, x, y, z)) {
      L.set(x, y, z, snow);
      const below = L.get(x, y - 1, z);
      if (D.blocks.hasProp(below, 'snowy')) L.set(x, y - 1, z, D.blocks.with(below, 'snowy', 'true'));
    }
  }
  return true;
};
FEATURES.block_blob = (D, c, r, x, y, z) => {
  const L = D.L, on = D.pred(c.can_place_on), s = D.state(c.state);
  while (y > L.minY + 3 && !on(x, y - 1, z)) y--;
  if (y <= L.minY + 3) return false;
  for (let i = 0; i < 3; i++) {
    const xr = r.nextIntB(2), yr = r.nextIntB(2), zr = r.nextIntB(2), tr = f(f((xr + yr + zr) * f(0.333)) + 0.5), lim = f(tr * tr);
    for (let dz = -zr; dz <= zr; dz++) for (let dy = -yr; dy <= yr; dy++) for (let dx = -xr; dx <= xr; dx++) if (dx * dx + dy * dy + dz * dz <= lim) L.set(x + dx, y + dy, z + dz, s);
    x += -1 + r.nextIntB(2); y += -r.nextIntB(2); z += -1 + r.nextIntB(2);
  }
  return true;
};
FEATURES.underwater_magma = (D, c, r, ox, oy, oz) => {
  const L = D.L, water = L.WATER, magma = D.id('magma_block'), range: number = c.floor_search_range, rad: number = c.placement_radius_around_floor, p = f(c.placement_probability_per_valid_position);
  if (L.get(ox, oy, oz) !== water) return false;
  let y = oy;
  for (let i = 1; i < range && L.get(ox, y, oz) === water; i++) y--;
  if (L.get(ox, y, oz) === water) return false;
  const visible = (x: number, yy: number, z: number, dir: number) => !D.info.faceFull[L.get(x, yy, z) * 6 + dir];
  let placed = 0;
  for (let z = oz - rad; z <= oz + rad; z++) for (let yy = y - rad; yy <= y + rad; yy++) for (let x = ox - rad; x <= ox + rad; x++) {
    if (!(r.nextFloat() < p)) continue;
    const s = L.get(x, yy, z);
    if (s === water || L.isAir(s) || visible(x, yy - 1, z, UP)) continue;
    let ok = true;
    for (const d of HORIZONTAL) if (visible(x + DX[d], yy, z + DZ[d], OPPOSITE[d])) { ok = false; break; }
    if (ok) { L.set(x, yy, z, magma); placed++; }
  }
  return placed > 0;
};
FEATURES.block_pile = (D, c, r, ox, oy, oz) => {
  const L = D.L, prov = D.prov(c.state_provider), path = D.blocks.block('dirt_path');
  if (oy < L.minY + 5) return false;
  const xr = 2 + r.nextIntB(2), zr = 2 + r.nextIntB(2);
  const tryPlace = (x: number, y: number, z: number) => {
    if (!L.isEmpty(x, y, z)) return;
    const below = L.get(x, y - 1, z);
    if (D.blocks.stateBlock[below] === path ? r.nextBoolean() : L.sturdy(below, UP)) L.set(x, y, z, prov(r, x, y, z));
  };
  for (let z = oz - zr; z <= oz + zr; z++) for (let y = oy; y <= oy + 1; y++) for (let x = ox - xr; x <= ox + xr; x++) {
    const xd = ox - x, zd = oz - z;
    if (xd * xd + zd * zd <= f(f(r.nextFloat() * 10.0) - f(r.nextFloat() * 6.0))) tryPlace(x, y, z);
    else if (r.nextFloat() < 0.031) tryPlace(x, y, z);
  }
  return true;
};
void F;
