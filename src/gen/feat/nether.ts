// The Nether's features: lava deltas, netherrack blobs, basalt column clusters and pillars, huge fungi, glowstone and
// wart spread, projected patches.
import { f } from '../num';
import { sampleInt } from '../providers';
import type { RandomSource } from '../random';
import { FEATURES, Core } from './core';
import { DX, DY, DZ, DIR_ID, UP } from './level';

/**
 * BlockPos.withinBoxByManhattanDistance: positions by growing Manhattan distance (x outer, y, then z and its mirror),
 * up to the sum of the reaches. `visit` gets the distance and returns false to stop.
 */
export function manhattan(ox: number, oy: number, oz: number, rx: number, ry: number, rz: number, visit: (x: number, y: number, z: number, depth: number) => boolean) {
  const maxDepth = rx + ry + rz;
  for (let depth = 0; depth <= maxDepth; depth++) {
    const mx = Math.min(rx, depth);
    for (let x = -mx; x <= mx; x++) {
      const my = Math.min(ry, depth - Math.abs(x));
      for (let y = -my; y <= my; y++) {
        const zz = depth - Math.abs(x) - Math.abs(y);
        if (zz > rz) continue;
        if (!visit(ox + x, oy + y, oz + zz, depth)) return;
        if (zz !== 0 && !visit(ox + x, oy + y, oz - zz, depth)) return;
      }
    }
  }
}
/** Mth.nextInt(random, min, max) */
const nextIntIn = (r: RandomSource, min: number, max: number) => (min >= max ? min : r.nextIntB(max - min + 1) + min);
const blockOf = (D: Core, s: number) => D.blocks.stateBlock[s];

// ---------------- DeltaFeature
FEATURES.delta_feature = (D, c, r, ox, oy, oz) => {
  const L = D.L, contents = D.state(c.contents), rim = D.state(c.rim), cb = blockOf(D, contents);
  const cannot = new Set(['bedrock', 'nether_bricks', 'nether_brick_fence', 'nether_brick_stairs', 'nether_wart', 'chest', 'spawner'].map((n) => D.blocks.block(n)));
  const clear = (x: number, y: number, z: number): boolean => {
    const b = blockOf(D, L.get(x, y, z));
    if (b === cb || cannot.has(b)) return false;
    for (let d = 0; d < 6; d++) {
      const air = L.isAir(L.get(x + DX[d], y + DY[d], z + DZ[d]));
      if ((air && d !== UP) || (!air && d === UP)) return false;
    }
    return true;
  };
  let any = false;
  const spawnRim = r.nextDouble() < 0.9;
  const rimX = spawnRim ? sampleInt(c.rim_size, r) : 0, rimZ = spawnRim ? sampleInt(c.rim_size, r) : 0;
  const hasRim = spawnRim && rimX !== 0 && rimZ !== 0;
  const radX = sampleInt(c.size, r), radZ = sampleInt(c.size, r), limit = Math.max(radX, radZ);
  manhattan(ox, oy, oz, radX, 0, radZ, (x, y, z, depth) => {
    if (depth > limit) return false;
    if (clear(x, y, z)) {
      if (hasRim) { any = true; L.set(x, y, z, rim); }
      if (clear(x + rimX, y, z + rimZ)) { any = true; L.set(x + rimX, y, z + rimZ, contents); }
    }
    return true;
  });
  return any;
};

// ---------------- ReplaceBlobsFeature
FEATURES.netherrack_replace_blobs = (D, c, r, ox, oy, oz) => {
  const L = D.L, target = blockOf(D, D.state(c.target)), repl = D.state(c.state);
  // findTarget from the origin clamped into the world, downwards
  let y = Math.min(Math.max(oy, L.minY + 1), L.topY - 1), found = false;
  for (; y > L.minY + 1; y--) if (blockOf(D, L.get(ox, y, oz)) === target) { found = true; break; }
  if (!found) return false;
  const rx = sampleInt(c.radius, r), ry = sampleInt(c.radius, r), rz = sampleInt(c.radius, r), max = Math.max(rx, Math.max(ry, rz));
  let any = false;
  manhattan(ox, y, oz, rx, ry, rz, (x, yy, z, depth) => {
    if (depth > max) return false;
    if (blockOf(D, L.get(x, yy, z)) === target) { L.set(x, yy, z, repl); any = true; }
    return true;
  });
  return any;
};

// ---------------- SteppedColumnClusterFeature (basalt columns)
FEATURES.stepped_column_cluster = (D, c, r, ox, oy, oz) => {
  const L = D.L, prov = D.prov(c.block), through = D.pred(c.continue_through), can = D.pred(c.can_replace), cannot = D.blockSet(c.cannot_place_on);
  const canPlaceAt = (x: number, y: number, z: number): boolean => { if (!can(x, y, z)) return false; const below = L.get(x, y - 1, z); return !L.isAir(below) && !cannot[below]; };
  const findSurface = (x: number, y: number, z: number, limit: number): number | null => {
    while (y > L.minY + 1 && limit > 0) { limit--; if (canPlaceAt(x, y, z)) return y; y--; }
    return null;
  };
  const findAir = (x: number, y: number, z: number, limit: number): number | null => {
    while (y <= L.topY - 1 && limit > 0) { limit--; const s = L.get(x, y, z); if (cannot[s]) return null; if (L.isAir(s)) return y; y++; }
    return null;
  };
  const placeColumn = (px: number, py: number, pz: number, height: number, reach: number): boolean => {
    let any = false;
    for (let z = pz - reach; z <= pz + reach; z++) for (let x = px - reach; x <= px + reach; x++) {
      const steps = Math.abs(x - px) + Math.abs(z - pz);
      const top = can(x, py, z) ? findSurface(x, py, z, steps) : findAir(x, py, z, steps);
      if (top === null) continue;
      let left = height - (steps >> 1), y = top;
      while (left >= 0) {
        if (can(x, y, z)) { L.set(x, y, z, prov(r, x, y, z)); y++; any = true; }
        else { if (!through(x, y, z)) break; y++; }
        left--;
      }
    }
    return any;
  };
  if (!canPlaceAt(ox, oy, oz)) return false;
  const height = sampleInt(c.height, r), reach = Math.min(height, sampleInt(c.cluster_reach, r)), count = sampleInt(c.column_count, r), w = reach * 2 + 1;
  let placed = false;
  // BlockPos.randomBetweenClosed: each position is drawn just before its column is placed
  for (let i = 0; i < count; i++) {
    const px = ox - reach + r.nextIntB(w), py = oy + r.nextIntB(1), pz = oz - reach + r.nextIntB(w);
    const left = height - (Math.abs(px - ox) + Math.abs(py - oy) + Math.abs(pz - oz));
    if (left >= 0 && placeColumn(px, py, pz, left, sampleInt(c.column_reach, r))) placed = true;
  }
  return placed;
};

// ---------------- SingleBlockPillarFeature
FEATURES.single_block_pillar = (D, c, r, ox, oy, oz) => {
  const L = D.L, prov = D.prov(c.block), can = c.can_replace ? D.pred(c.can_replace) : () => true, dir = DIR_ID[String(c.direction)], chance = f(c.chance_to_continue ?? 1);
  let x = ox, y = oy, z = oz;
  while (can(x, y, z) && r.nextFloat() < chance && !L.outsideBuildHeight(y)) { L.set(x, y, z, prov(r, x, y, z)); x += DX[dir]; y += DY[dir]; z += DZ[dir]; }
  x -= DX[dir]; y -= DY[dir]; z -= DZ[dir];
  if (c.cap_feature) D.place(D.placed(c.cap_feature), r, x, y, z);
  return true;
};

// ---------------- ProjectedRandomPatchySquare
FEATURES.projected_random_patchy_square = (D, c, r, ox, oy, oz) => {
  const L = D.L, prov = D.prov(c.block), through = D.pred(c.project_through), size = sampleInt(c.size, r), bound = size * size + 1, maxDrop: number = c.max_projection_height;
  for (let dx = -size; dx <= size; dx++) for (let dz = -size; dz <= size; dz++) {
    if (r.nextIntB(bound) >= bound - Math.abs(dx) * Math.abs(dz)) continue;
    const x = ox + dx, z = oz + dz; let y = oy, drop = maxDrop;
    while (through(x, y - 1, z)) { y--; if (--drop <= 0) break; }
    const s = prov(r, x, y, z);
    if (s >= 0) L.set(x, y, z, s);
  }
  return true;
};

// ---------------- RandomNeighborSpreadFeature (glowstone, the nether wart blocks of weeping vines)
FEATURES.random_neighbor_spread = (D, c, r, ox, oy, oz) => {
  const L = D.L, prov = D.prov(c.block), accepted = D.blockSet(c.accepted_neighbors), can = D.pred(c.can_replace);
  L.set(ox, oy, oz, prov(r, ox, oy, oz));
  const attempts = sampleInt(c.attempts, r);
  for (let i = 0; i < attempts; i++) {
    const x = ox + sampleInt(c.xz_offset, r), y = oy + sampleInt(c.y_offset, r), z = oz + sampleInt(c.xz_offset, r);
    if (!can(x, y, z)) continue;
    let n = 0;
    for (let d = 0; d < 6; d++) { if (accepted[L.get(x + DX[d], y + DY[d], z + DZ[d])]) n++; if (n > 1) break; }
    if (n === 1) L.set(x, y, z, prov(r, x, y, z));
  }
  return true;
};

// ---------------- HugeFungusFeature
FEATURES.huge_fungus = (D, c, r, ox, oy, oz) => {
  const L = D.L, base = blockOf(D, D.state(c.valid_base_block)), stem = D.state(c.stem_state), hat = D.state(c.hat_state), decor = D.state(c.decor_state);
  const plants = D.pred(c.replaceable_blocks), planted = !!c.planted, hatBlock = blockOf(D, hat);
  if (blockOf(D, L.get(ox, oy - 1, oz)) !== base) return false;
  let total = nextIntIn(r, 4, 13);
  if (r.nextIntB(12) === 0) total *= 2;
  if (!planted && oy + total + 1 >= D.genY.height) return false;
  const huge = !planted && r.nextFloat() < f(0.06);
  L.set(ox, oy, oz, 0);
  const replaceable = (x: number, y: number, z: number, plantsToo: boolean) => L.replaceable(L.get(x, y, z)) || (plantsToo && plants(x, y, z));
  // Level.destroyBlock of a planted fungus: the drops of what it grows through are not kept here
  const destroy = (x: number, y: number, z: number) => { if (!L.isAir(L.get(x, y - 1, z))) L.set(x, y, z, 0); };
  // placeStem
  const sr = huge ? 1 : 0;
  for (let dx = -sr; dx <= sr; dx++) for (let dz = -sr; dz <= sr; dz++) {
    const corner = huge && Math.abs(dx) === sr && Math.abs(dz) === sr;
    for (let dy = 0; dy < total; dy++) {
      const x = ox + dx, y = oy + dy, z = oz + dz;
      if (!replaceable(x, y, z, true)) continue;
      if (planted) { destroy(x, y, z); L.set(x, y, z, stem); }
      else if (corner) { if (r.nextFloat() < f(0.1)) L.set(x, y, z, stem); }
      else L.set(x, y, z, stem);
    }
  }
  // placeHat
  const vines = D.is(hat, 'nether_wart_block'), vinesPlant = D.id('weeping_vines_plant');
  const vinesColumn = (x: number, y: number, z: number) => {
    if (!L.isEmpty(x, y, z)) return;
    let goal = nextIntIn(r, 1, 5);
    if (r.nextIntB(7) === 0) goal *= 2;
    for (let h = 0; h <= goal; h++) {
      if (L.isEmpty(x, y, z)) {
        if (h === goal || !L.isEmpty(x, y - 1, z)) { L.set(x, y, z, D.blocks.with(D.id('weeping_vines'), 'age', String(nextIntIn(r, 23, 25)))); break; }
        L.set(x, y, z, vinesPlant);
      }
      y--;
    }
  };
  const hatBlockAt = (x: number, y: number, z: number, decorP: number, hatP: number, vineP: number) => {
    if (r.nextFloat() < decorP) L.set(x, y, z, decor);
    else if (r.nextFloat() < hatP) { L.set(x, y, z, hat); if (r.nextFloat() < vineP) vinesColumn(x, y - 1, z); }
  };
  const hatDrop = (x: number, y: number, z: number) => {
    if (blockOf(D, L.get(x, y - 1, z)) === hatBlock) L.set(x, y, z, hat);
    else if (r.nextFloat() < 0.15) { L.set(x, y, z, hat); if (vines && r.nextIntB(11) === 0) vinesColumn(x, y - 1, z); }
  };
  const hatHeight = Math.min(r.nextIntB(1 + Math.trunc(total / 3)) + 5, total), hatStart = total - hatHeight;
  for (let dy = hatStart; dy <= total; dy++) {
    let radius = dy < total - r.nextIntB(3) ? 2 : 1;
    if (hatHeight > 8 && dy < hatStart + 4) radius = 3;
    if (huge) radius++;
    for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
      const edgeX = dx === -radius || dx === radius, edgeZ = dz === -radius || dz === radius;
      const inside = !edgeX && !edgeZ && dy !== total, corner = edgeX && edgeZ, bottom = dy < hatStart + 3;
      const x = ox + dx, y = oy + dy, z = oz + dz;
      if (!replaceable(x, y, z, false)) continue;
      if (planted) destroy(x, y, z);
      if (bottom) { if (!inside) hatDrop(x, y, z); }
      else if (inside) hatBlockAt(x, y, z, f(0.1), f(0.2), vines ? f(0.1) : 0);
      else if (corner) hatBlockAt(x, y, z, f(0.01), f(0.7), vines ? f(0.083) : 0);
      else hatBlockAt(x, y, z, f(5.0e-4), f(0.98), vines ? f(0.07) : 0);
    }
  }
  return true;
};
