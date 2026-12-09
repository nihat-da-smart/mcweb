// The End's features: the obsidian spikes around the middle (with their crystals and the cages of two of them), the
// obsidian platform players arrive on, the small floating islands, chorus plants and the gateways back to the middle.
import { LegacyRandom, type RandomSource } from '../random';
import { FEATURES, type Core } from './core';

/** EndSpikeFeature.EndSpike */
export interface EndSpike { x: number; z: number; radius: number; height: number; guarded: boolean }
const spikeCache = new Map<bigint, EndSpike[]>();
/**
 * EndSpikeFeature.getSpikesForLevel: ten spikes on a ring of 42 blocks; their sizes (radius and height) are shuffled by a
 * number drawn from the world seed
 */
export function endSpikes(seed: bigint): EndSpike[] {
  const key = new LegacyRandom(seed).nextLong() & 65535n;
  let list = spikeCache.get(key);
  if (list) return list;
  // Util.toShuffledList
  const r = new LegacyRandom(key), sizes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = sizes.length; i > 1; i--) { const j = r.nextIntB(i), t = sizes[i - 1]; sizes[i - 1] = sizes[j]; sizes[j] = t; }
  list = [];
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(42.0 * Math.cos(2.0 * (-Math.PI + (Math.PI / 10) * i))), z = Math.floor(42.0 * Math.sin(2.0 * (-Math.PI + (Math.PI / 10) * i)));
    const size = sizes[i];
    list.push({ x, z, radius: 2 + Math.trunc(size / 3), height: 76 + size * 3, guarded: size === 1 || size === 2 });
  }
  spikeCache.set(key, list);
  return list;
}

/** EndSpikeFeature.place: the spikes whose middle is in this chunk */
FEATURES.end_spike = (D, c, r, ox, _oy, oz) => {
  const spikes: EndSpike[] = c.spikes?.length ? c.spikes.map((s: any) => ({ x: s.centerX ?? 0, z: s.centerZ ?? 0, radius: s.radius ?? 0, height: s.height ?? 0, guarded: !!s.guarded })) : endSpikes(D.seed);
  for (const s of spikes) if (s.x >> 4 === ox >> 4 && s.z >> 4 === oz >> 4) placeSpike(D, c, r, s);
  return true;
};
/** EndSpikeFeature.placeSpike: an obsidian pillar (air above 65 around it), a cage of iron bars on the guarded ones, a crystal on bedrock in fire */
function placeSpike(D: Core, c: any, r: RandomSource, s: EndSpike) {
  const L = D.L, obsidian = D.id('obsidian'), air = 0, rad = s.radius;
  for (let x = s.x - rad; x <= s.x + rad; x++) for (let z = s.z - rad; z <= s.z + rad; z++) for (let y = L.minY; y <= s.height + 10; y++) {
    const dx = x - s.x, dz = z - s.z;
    if (dx * dx + dz * dz <= rad * rad + 1 && y < s.height) L.set(x, y, z, obsidian);
    else if (y > 65) L.set(x, y, z, air);
  }
  if (s.guarded) {
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = 0; dy <= 3; dy++) {
      const xs = Math.abs(dx) === 2, zs = Math.abs(dz) === 2, top = dy === 3;
      if (!(xs || zs || top)) continue;
      const xe = dx === -2 || dx === 2 || top, ze = dz === -2 || dz === 2 || top;
      L.set(s.x + dx, s.height + dy, s.z + dz, D.id('iron_bars', { north: String(xe && dz !== -2), south: String(xe && dz !== 2), west: String(ze && dx !== -2), east: String(ze && dx !== 2), waterlogged: 'false' }));
    }
  }
  // the crystal, its bedrock and its fire (EntityType.END_CRYSTAL snapped to the middle, one block over the top)
  D.ents?.push({ x: s.x + 0.5, y: s.height + 1, z: s.z + 0.5, yaw: r.nextFloat() * 360, nbt: { id: 'minecraft:end_crystal', ShowBottom: true, Invulnerable: !!c.crystal_invulnerable, ...(c.crystal_beam_target ? { BeamTarget: c.crystal_beam_target } : {}) } });
  L.set(s.x, s.height, s.z, D.id('bedrock'));
  L.set(s.x, s.height + 1, s.z, D.id('fire'));
}

/** EndPlatformFeature.createEndPlatform: a 5 x 5 floor of obsidian under three layers of air */
export function endPlatform(get: (x: number, y: number, z: number) => number, set: (x: number, y: number, z: number, s: number) => void, obsidian: number, sameBlock: (a: number, b: number) => boolean, ox: number, oy: number, oz: number) {
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy < 3; dy++) {
    const want = dy === -1 ? obsidian : 0, x = ox + dx, y = oy + dy, z = oz + dz;
    if (!sameBlock(get(x, y, z), want)) set(x, y, z, want);
  }
}
FEATURES.end_platform = (D, _c, _r, ox, oy, oz) => {
  const L = D.L, sb = D.blocks.stateBlock;
  endPlatform((x, y, z) => L.get(x, y, z), (x, y, z, s) => L.set(x, y, z, s), D.id('obsidian'), (a, b) => sb[a] === sb[b], ox, oy, oz);
  return true;
};

/** EndIslandFeature: a small upside down cone of end stone */
FEATURES.end_island = (D, _c, r, ox, oy, oz) => {
  const L = D.L, stone = D.id('end_stone');
  let size = r.nextIntB(3) + 4.0;
  for (let y = 0; size > 0.5; y--) {
    for (let x = Math.floor(-size); x <= Math.ceil(size); x++) for (let z = Math.floor(-size); z <= Math.ceil(size); z++) {
      if (x * x + z * z <= Math.fround(Math.fround(size + 1) * Math.fround(size + 1))) L.set(ox + x, oy + y, oz + z, stone);
    }
    size = Math.fround(size - Math.fround(r.nextIntB(2) + 0.5));
  }
  return true;
};

/** EndGatewayFeature: the gateway block in a frame of bedrock, its exit kept with the chunk's block entities */
FEATURES.end_gateway = (D, c, _r, ox, oy, oz) => {
  const L = D.L, bedrock = D.id('bedrock');
  for (let x = ox - 1; x <= ox + 1; x++) for (let y = oy - 2; y <= oy + 2; y++) for (let z = oz - 1; z <= oz + 1; z++) {
    const sx = x === ox, sy = y === oy, sz = z === oz, end = Math.abs(y - oy) === 2;
    if (sx && sy && sz) {
      L.set(x, y, z, D.id('end_gateway'));
      if (c.exit) D.bes?.push({ x, y, z, nbt: { id: 'minecraft:end_gateway', exit_portal: c.exit, ExactTeleport: !!c.exact } });
    } else if (sy) L.set(x, y, z, 0);
    else if (end && sx && sz) L.set(x, y, z, bedrock);
    else if ((sx || sz) && !end) L.set(x, y, z, bedrock);
    else L.set(x, y, z, 0);
  }
  return true;
};

/** ChorusPlantFeature: a chorus plant on end stone */
FEATURES.chorus_plant = (D, _c, r, ox, oy, oz) => {
  const L = D.L;
  if (!L.isEmpty(ox, oy, oz) || !D.tag('supports_chorus_plant')[L.get(ox, oy - 1, oz)]) return false;
  chorusPlant(D, r, ox, oy, oz, 8);
  return true;
};

const HX = [0, 1, 0, -1], HZ = [-1, 0, 1, 0];
/** ChorusPlantBlock.getStateWithConnections: joined to the plant and flowers around, and down to what supports it */
export function chorusConnections(get: (x: number, y: number, z: number) => number, isPlant: (s: number) => boolean, isFlower: (s: number) => boolean, supports: (s: number) => boolean, x: number, y: number, z: number) {
  const j = (s: number) => isPlant(s) || isFlower(s), d = get(x, y - 1, z);
  return {
    down: String(j(d) || supports(d)), up: String(j(get(x, y + 1, z))), north: String(j(get(x, y, z - 1))), east: String(j(get(x + 1, y, z))), south: String(j(get(x, y, z + 1))), west: String(j(get(x - 1, y, z))),
  };
}
/** ChorusFlowerBlock.generatePlant and growTreeRecursive */
function chorusPlant(D: Core, r: RandomSource, ox: number, oy: number, oz: number, spread: number) {
  const L = D.L, sb = D.blocks.stateBlock, plant = D.blocks.block('chorus_plant'), flower = D.blocks.block('chorus_flower'), sup = D.tag('supports_chorus_plant');
  const conn = (x: number, y: number, z: number) => D.id('chorus_plant', chorusConnections((a, b2, c2) => L.get(a, b2, c2), (s) => sb[s] === plant, (s) => sb[s] === flower, (s) => sup[s] === 1, x, y, z));
  const put = (x: number, y: number, z: number) => L.set(x, y, z, conn(x, y, z));
  const emptyAround = (x: number, y: number, z: number, ignore: number) => { for (let d = 0; d < 4; d++) if (d !== ignore && !L.isEmpty(x + HX[d], y, z + HZ[d])) return false; return true; };
  put(ox, oy, oz);
  const grow = (cx: number, cy: number, cz: number, depth: number) => {
    let height = r.nextIntB(4) + 1;
    if (depth === 0) height++;
    for (let i = 0; i < height; i++) {
      if (!emptyAround(cx, cy + i + 1, cz, -1)) return;
      put(cx, cy + i + 1, cz); put(cx, cy + i, cz);
    }
    let stem = false;
    if (depth < 4) {
      let stems = r.nextIntB(4);
      if (depth === 0) stems++;
      for (let i = 0; i < stems; i++) {
        // Direction.Plane.HORIZONTAL.getRandomDirection: north, east, south, west
        const d = r.nextIntB(4), tx = cx + HX[d], ty = cy + height, tz = cz + HZ[d];
        if (Math.abs(tx - ox) < spread && Math.abs(tz - oz) < spread && L.isEmpty(tx, ty, tz) && L.isEmpty(tx, ty - 1, tz) && emptyAround(tx, ty, tz, (d + 2) & 3)) {
          stem = true;
          put(tx, ty, tz); put(tx - HX[d], ty, tz - HZ[d]);
          grow(tx, ty, tz, depth + 1);
        }
      }
    }
    if (!stem) L.set(cx, cy + height, cz, D.id('chorus_flower', { age: '5' }));
  };
  grow(ox, oy, oz, 0);
}
