// Underground and plant-growth features: vegetation patches, azalea root systems, vines, multiface growth (glow lichen, sculk veins), dungeons, geodes.
import { f } from '../num';
import { sampleInt } from '../providers';
import { LegacyRandom, WorldgenRandom, RandomSource } from '../random';
import { NormalNoiseDef, Noise } from '../noise';
import { FEATURES, Core } from './core';
import { MIN_Y, DX, DY, DZ, HORIZONTAL, OPPOSITE, DIR_NAMES, UP, DOWN, NORTH, SOUTH, EAST, WEST, WORLD_SURFACE, CLOCKWISE } from './level';
import { JSet, pack, ux, uy, uz, setOrigin } from './tree';
import { shuffle, multifaceState, spreadRandom, mfConfig } from './multiface';


// ---------------- vegetation patches (moss, clay pools)
function groundPatch(D: Core, c: any, r: RandomSource, ox: number, oy: number, oz: number, xRadius: number, zRadius: number): JSet {
  const L = D.L, replaceable = D.blockSet(c.replaceable), ground = D.prov(c.ground_state), inwards = c.surface === 'ceiling' ? UP : DOWN, outwards = OPPOSITE[inwards];
  const edgeChance = f(c.extra_edge_column_chance), range: number = c.vertical_range, bottomChance = f(c.extra_bottom_block_chance), sb = D.blocks.stateBlock;
  const surface = new JSet();
  for (let dx = -xRadius; dx <= xRadius; dx++) {
    const xEdge = dx === -xRadius || dx === xRadius;
    for (let dz = -zRadius; dz <= zRadius; dz++) {
      const zEdge = dz === -zRadius || dz === zRadius, edge = xEdge || zEdge, corner = xEdge && zEdge;
      if (corner || (edge && !(edgeChance !== 0 && !(r.nextFloat() > edgeChance)))) continue;
      const x = ox + dx, z = oz + dz; let y = oy;
      for (let k = 0; L.isAir(L.get(x, y, z)) && k < range; k++) y += DY[inwards];
      for (let k = 0; !L.isAir(L.get(x, y, z)) && k < range; k++) y += DY[outwards];
      let by = y + DY[inwards];
      const below = L.get(x, by, z);
      if (!(L.isAir(L.get(x, y, z)) && L.sturdy(below, outwards))) continue;
      const depth = sampleInt(c.depth, r) + (bottomChance > 0 && r.nextFloat() < bottomChance ? 1 : 0), groundY = by;
      let placed = true;
      for (let i = 0; i < depth; i++) {
        const s = ground(r, x, by, z), cur = L.get(x, by, z);
        if (sb[s] === sb[cur]) continue;
        if (!replaceable[cur]) { placed = i !== 0; break; }
        L.set(x, by, z, s); by += DY[inwards];
      }
      if (placed) surface.add(pack(x, groundY, z));
    }
  }
  return surface;
}
FEATURES.vegetation_patch = (D, c, r, ox, oy, oz) => {
  setOrigin(D.L.ox, D.L.oz);
  const xr = sampleInt(c.xz_radius, r) + 1, zr = sampleInt(c.xz_radius, r) + 1, surface = groundPatch(D, c, r, ox, oy, oz, xr, zr), chance = f(c.vegetation_chance);
  const veg = D.placed(c.vegetation_feature), up = c.surface === 'ceiling' ? -1 : 1, list = surface.toArray();
  for (const k of list) if (chance > 0 && r.nextFloat() < chance) { const x = ux(k), y = uy(k), z = uz(k); D.place(veg, r, x, y + up, z); setOrigin(D.L.ox, D.L.oz); }
  return list.length > 0;
};
FEATURES.waterlogged_vegetation_patch = (D, c, r, ox, oy, oz) => {
  setOrigin(D.L.ox, D.L.oz);
  const L = D.L, xr = sampleInt(c.xz_radius, r) + 1, zr = sampleInt(c.xz_radius, r) + 1, surface = groundPatch(D, c, r, ox, oy, oz, xr, zr), chance = f(c.vegetation_chance);
  const water = new JSet();
  for (const k of surface.toArray()) {
    const x = ux(k), y = uy(k), z = uz(k); let exposed = false;
    for (const d of [NORTH, EAST, SOUTH, WEST, DOWN]) if (!L.sturdy(L.get(x + DX[d], y + DY[d], z + DZ[d]), OPPOSITE[d])) { exposed = true; break; }
    if (!exposed) water.add(k);
  }
  const list = water.toArray();
  for (const k of list) L.set(ux(k), uy(k), uz(k), L.WATER);
  const veg = D.placed(c.vegetation_feature), b = D.blocks;
  for (const k of list) {
    if (!(chance > 0 && r.nextFloat() < chance)) continue;
    const x = ux(k), y = uy(k), z = uz(k);
    const ok = D.place(veg, r, x, y, z); setOrigin(L.ox, L.oz);
    if (ok) { const s = L.get(x, y, z); if (b.hasProp(s, 'waterlogged') && b.get(s, 'waterlogged') !== 'true') L.set(x, y, z, b.with(s, 'waterlogged', 'true')); }
  }
  return list.length > 0;
};

// ---------------- azalea root system
FEATURES.root_system = (D, c, r, ox, oy, oz) => {
  const L = D.L;
  if (!L.isAir(L.get(ox, oy, oz))) return false;
  const allowed = D.pred(c.allowed_tree_position), tree = D.placed(c.feature), space: number = c.required_vertical_space_for_tree, waterMax: number = c.allowed_vertical_water_for_tree;
  const testDist: number = c.level_test_distance ?? 0, deviation: number = c.max_level_deviation ?? 0;
  const spaceForTree = (x: number, y: number, z: number): boolean => {
    for (let i = 1; i <= space; i++) { const s = L.get(x, y + i, z); if (!(L.isAir(s) || (i + 1 <= waterMax && L.isWater(s)))) return false; }
    if (testDist > 0) for (const d of [SOUTH, WEST, NORTH, EAST]) {
      const cx = x + DX[d] * testDist, cz = z + DZ[d] * testDist;
      if (L.isAir(L.get(cx, y - deviation, cz)) || !L.isAir(L.get(cx, y + deviation, cz))) return false;
    }
    return true;
  };
  let wy = oy, placedTree = false;
  for (let y = 0; y < c.root_column_max_height; y++) {
    wy++;
    if (L.height(WORLD_SURFACE, ox, oz) < wy) break;
    if (allowed(ox, wy, oz) && spaceForTree(ox, wy, oz)) {
      const below = L.get(ox, wy - 1, oz);
      if (L.isLava(below) || !L.solid(below)) break;
      if (D.place(tree, r, ox, wy, oz)) {
        const rootSet = D.blockSet(c.root_replaceable), prov = D.prov(c.root_state_provider), rad: number = c.root_radius;
        for (let yy = oy; yy < oy + y; yy++) for (let i = 0; i < c.root_placement_attempts; i++) {
          const x = ox + r.nextIntB(rad) - r.nextIntB(rad), z = oz + r.nextIntB(rad) - r.nextIntB(rad);
          if (rootSet[L.get(x, yy, z)]) L.set(x, yy, z, prov(r, x, yy, z));
        }
        placedTree = true; break;
      }
    }
  }
  if (placedTree) {
    const hr: number = c.hanging_root_radius, span: number = c.hanging_roots_vertical_span, prov = D.prov(c.hanging_root_state_provider);
    for (let i = 0; i < c.hanging_root_placement_attempts; i++) {
      const x = ox + r.nextIntB(hr) - r.nextIntB(hr), y = oy + r.nextIntB(span) - r.nextIntB(span), z = oz + r.nextIntB(hr) - r.nextIntB(hr);
      if (!L.isEmpty(x, y, z)) continue;
      const s = prov(r, x, y, z);
      if (D.rules.canSurvive(s, x, y, z, L) && L.sturdy(L.get(x, y + 1, z), DOWN)) L.set(x, y, z, s);
    }
  }
  return true;
};

// ---------------- vines and multiface growth
FEATURES.vines = (D, _c, _r, x, y, z) => {
  const L = D.L;
  if (!L.isEmpty(x, y, z)) return false;
  for (let d = 1; d < 6; d++) if (D.rules.multifaceAttach(L.get(x + DX[d], y + DY[d], z + DZ[d]), d)) { L.set(x, y, z, D.id('vine', { [DIR_NAMES[d]]: 'true' })); return true; }
  return false;
};
FEATURES.multiface_growth = (D, c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, block = b.block(c.block), on = D.blockSet(c.can_be_placed_on), range: number = c.search_range ?? 10, chance = f(c.chance_of_spreading ?? 0.5), cfg = mfConfig(D, block);
  const airOrWater = (s: number) => L.isAir(s) || b.stateBlock[s] === b.stateBlock[L.WATER];
  const origin = L.get(ox, oy, oz);
  if (!airOrWater(origin)) return false;
  const valid: number[] = [];
  if (c.can_place_on_ceiling) valid.push(UP);
  if (c.can_place_on_floor) valid.push(DOWN);
  if (c.can_place_on_wall) valid.push(...HORIZONTAL);
  const tryPlace = (x: number, y: number, z: number, old: number, dirs: number[]): boolean => {
    for (const d of dirs) {
      if (!on[L.get(x + DX[d], y + DY[d], z + DZ[d])]) continue;
      const ns = multifaceState(D, block, old, x, y, z, d);
      if (ns < 0) return false;
      L.set(x, y, z, ns); L.markPost(x, y, z);
      if (r.nextFloat() < chance) spreadRandom(D, cfg, ns, x, y, z, d, r, true);
      return true;
    }
    return false;
  };
  const dirs = valid.slice(); shuffle(dirs, r);
  if (tryPlace(ox, oy, oz, origin, dirs)) return true;
  for (const sd of dirs) {
    const pd = valid.filter((d) => d !== OPPOSITE[sd]); shuffle(pd, r);
    const x = ox + DX[sd], y = oy + DY[sd], z = oz + DZ[sd];
    for (let i = 0; i < range; i++) {
      const s = L.get(x, y, z);
      if (!airOrWater(s) && b.stateBlock[s] !== block) break;
      if (tryPlace(x, y, z, s, pd)) return true;
    }
  }
  return false;
};

// ---------------- dungeons
FEATURES.monster_room = (D, _c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, cannot = D.tag('features_cannot_replace'), air = L.CAVE_AIR, chest = b.block('chest'), spawner = b.block('spawner');
  const xr = r.nextIntB(2) + 2, minX = -xr - 1, maxX = xr + 1, zr = r.nextIntB(2) + 2, minZ = -zr - 1, maxZ = zr + 1;
  let holes = 0;
  for (let dx = minX; dx <= maxX; dx++) for (let dy = -1; dy <= 4; dy++) for (let dz = minZ; dz <= maxZ; dz++) {
    const x = ox + dx, y = oy + dy, z = oz + dz, solid = L.solid(L.get(x, y, z));
    if ((dy === -1 || dy === 4) && !solid) return false;
    if ((dx === minX || dx === maxX || dz === minZ || dz === maxZ) && dy === 0 && L.isEmpty(x, y, z) && L.isEmpty(x, y + 1, z)) holes++;
  }
  if (holes < 1 || holes > 5) return false;
  const safeSet = (x: number, y: number, z: number, s: number) => { if (!cannot[L.get(x, y, z)]) L.set(x, y, z, s); };
  const cobble = D.id('cobblestone'), mossy = D.id('mossy_cobblestone');
  for (let dx = minX; dx <= maxX; dx++) for (let dy = 3; dy >= -1; dy--) for (let dz = minZ; dz <= maxZ; dz++) {
    const x = ox + dx, y = oy + dy, z = oz + dz, s = L.get(x, y, z), sbk = b.stateBlock[s];
    if (dx === minX || dy === -1 || dz === minZ || dx === maxX || dz === maxZ) {
      if (y >= L.minY && !L.solid(L.get(x, y - 1, z))) L.set(x, y, z, air);
      else if (L.solid(s) && sbk !== chest) safeSet(x, y, z, dy === -1 && r.nextIntB(4) !== 0 ? mossy : cobble);
    } else if (sbk !== chest && sbk !== spawner) safeSet(x, y, z, air);
  }
  const solidRender = (x: number, y: number, z: number) => (L.flags[L.get(x, y, z)] & 4) !== 0;
  for (let cc = 0; cc < 2; cc++) for (let i = 0; i < 3; i++) {
    const x = ox + r.nextIntB(xr * 2 + 1) - xr, y = oy, z = oz + r.nextIntB(zr * 2 + 1) - zr;
    if (!L.isEmpty(x, y, z)) continue;
    let walls = 0; for (const d of HORIZONTAL) if (L.solid(L.get(x + DX[d], y, z + DZ[d]))) walls++;
    if (walls !== 1) continue;
    // StructurePiece.reorient
    let facing = -1, found = -1, isChest = false;
    for (const d of HORIZONTAL) {
      const n = L.get(x + DX[d], y, z + DZ[d]);
      if (b.stateBlock[n] === chest) { isChest = true; break; }
      if (L.flags[n] & 4) { if (found !== -1) { found = -1; break; } found = d; }
    }
    if (isChest) facing = NORTH;
    else if (found !== -1) facing = OPPOSITE[found];
    else {
      facing = NORTH;
      if (solidRender(x + DX[facing], y, z + DZ[facing])) facing = OPPOSITE[facing];
      if (solidRender(x + DX[facing], y, z + DZ[facing])) facing = CLOCKWISE[facing];
      if (solidRender(x + DX[facing], y, z + DZ[facing])) facing = OPPOSITE[facing];
    }
    safeSet(x, y, z, D.id('chest', { facing: DIR_NAMES[facing] }));
    // RandomizableContainer.setBlockEntityLootTable: the dungeon's loot, seeded here
    const seed = r.nextLong();
    if (b.stateBlock[L.get(x, y, z)] === chest) D.bes?.push({ x, y, z, nbt: { LootTable: 'minecraft:chests/simple_dungeon', LootTableSeed: String(seed) } });
    break;
  }
  safeSet(ox, oy, oz, D.id('spawner'));
  // MonsterRoomFeature.randomEntityId: a skeleton, a zombie (twice as likely) or a spider
  const mob = ['skeleton', 'zombie', 'zombie', 'spider'][r.nextIntB(4)];
  if (b.stateBlock[L.get(ox, oy, oz)] === spawner) D.bes?.push({ x: ox, y: oy, z: oz, nbt: { SpawnData: { entity: { id: 'minecraft:' + mob } } } });
  return true;
};

// ---------------- geodes
const geodeNoise = new Map<bigint, Noise>();
FEATURES.geode = (D, c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, bs = c.blocks, layers = c.layers ?? {}, crack = c.crack ?? {};
  const owd = c.outer_wall_distance ?? { min_inclusive: 4, max_inclusive: 5 }, dist = c.distribution_points ?? { min_inclusive: 3, max_inclusive: 4 }, pointOffset = c.point_offset ?? { min_inclusive: 1, max_inclusive: 2 };
  const minGen: number = c.min_gen_offset ?? -16, maxGen: number = c.max_gen_offset ?? 16, noiseMul: number = c.noise_multiplier ?? 0.05;
  const numPoints = sampleInt(dist, r);
  let noise = geodeNoise.get(D.seed);
  if (!noise) { noise = new NormalNoiseDef({ base_amplitude: 0.955388882960065, base_octave: -4 }).create(new WorldgenRandom(new LegacyRandom(D.seed))); geodeNoise.set(D.seed, noise); }
  const owdMax = typeof owd === 'number' ? owd : owd.max_inclusive ?? owd.value, adj = numPoints / owdMax;
  const innerAir = 1.0 / Math.sqrt(layers.filling ?? 1.7), innermost = 1.0 / Math.sqrt((layers.inner_layer ?? 2.2) + adj), innerCrust = 1.0 / Math.sqrt((layers.middle_layer ?? 3.2) + adj), outerCrust = 1.0 / Math.sqrt((layers.outer_layer ?? 4.2) + adj);
  const crackSize = 1.0 / Math.sqrt((crack.base_crack_size ?? 2.0) + r.nextDouble() / 2.0 + (numPoints > 3 ? adj : 0.0));
  const doCrack = r.nextFloat() < (crack.generate_crack_chance ?? 1.0), invalid = D.blockSet(bs.invalid_blocks), threshold: number = c.invalid_blocks_threshold;
  const pts: number[] = []; let bad = 0;
  for (let i = 0; i < numPoints; i++) {
    const x = ox + sampleInt(owd, r), y = oy + sampleInt(owd, r), z = oz + sampleInt(owd, r), s = L.get(x, y, z);
    if ((L.isAir(s) || invalid[s]) && ++bad > threshold) return false;
    pts.push(x, y, z, sampleInt(pointOffset, r));
  }
  const cracks: number[] = [];
  if (doCrack) {
    const k = r.nextIntB(4), co = numPoints * 2 + 1, cx = k === 0 || k === 2 ? co : 0, cz = k === 1 || k === 2 ? co : 0;
    for (const dy of [7, 5, 1]) cracks.push(ox + cx, oy + dy, oz + cz);
  }
  const cannot = D.blockSet(bs.cannot_replace), safeSet = (x: number, y: number, z: number, s: number) => { if (!cannot[L.get(x, y, z)]) L.set(x, y, z, s); };
  const filling = D.prov(bs.filling_provider), inner = D.prov(bs.inner_layer_provider), alt = D.prov(bs.alternate_inner_layer_provider), middle = D.prov(bs.middle_layer_provider), outer = D.prov(bs.outer_layer_provider);
  const altChance: number = c.use_alternate_layer0_chance ?? 0.0, requireAlt: boolean = c.placements_require_layer0_alternate ?? true, potChance: number = c.use_potential_placements_chance ?? 0.35, crackOff: number = crack.crack_point_offset ?? 2;
  const crystals: number[] = [];
  for (let z = oz + minGen; z <= oz + maxGen; z++) for (let y = oy + minGen; y <= oy + maxGen; y++) for (let x = ox + minGen; x <= ox + maxGen; x++) {
    const no = noise.get(x, y, z) * noiseMul; let shell = 0.0;
    for (let i = 0; i < pts.length; i += 4) { const dx = x - pts[i], dy = y - pts[i + 1], dz = z - pts[i + 2]; shell += 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz + pts[i + 3]) + no; }
    if (shell < outerCrust) continue;
    if (shell >= innerAir) { safeSet(x, y, z, filling(r, x, y, z)); continue; }
    let cs = 0.0;
    for (let i = 0; i < cracks.length; i += 3) { const dx = x - cracks[i], dy = y - cracks[i + 1], dz = z - cracks[i + 2]; cs += 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz + crackOff) + no; }
    if (doCrack && cs >= crackSize) {
      safeSet(x, y, z, 0);
      for (let d = 0; d < 6; d++) if (L.fluid[L.get(x + DX[d], y + DY[d], z + DZ[d])] & 3) L.fluidTick(x + DX[d], y + DY[d], z + DZ[d], 0);
    } else if (shell >= innermost) {
      const useAlt = r.nextFloat() < altChance;
      safeSet(x, y, z, (useAlt ? alt : inner)(r, x, y, z));
      if ((!requireAlt || useAlt) && r.nextFloat() < potChance) crystals.push(x, y, z);
    } else if (shell >= innerCrust) safeSet(x, y, z, middle(r, x, y, z));
    else if (shell >= outerCrust) safeSet(x, y, z, outer(r, x, y, z));
  }
  const placements: number[] = (bs.inner_placements as any[]).map((q) => D.state(q));
  for (let i = 0; i < crystals.length; i += 3) {
    let s = placements[r.nextIntB(placements.length)];
    for (let d = 0; d < 6; d++) {
      if (D.hasValue(s, 'facing', 'up')) s = b.with(s, 'facing', DIR_NAMES[d]);
      const x = crystals[i] + DX[d], y = crystals[i + 1] + DY[d], z = crystals[i + 2] + DZ[d], ps = L.get(x, y, z);
      if (b.hasProp(s, 'waterlogged')) s = b.with(s, 'waterlogged', String((L.fluid[ps] & 4) !== 0));
      if (L.isAir(ps) || (ps === L.WATER)) { safeSet(x, y, z, s); break; }
    }
  }
  return true;
};
