// /spreadplayers, as SpreadPlayersCommand runs it: the targets (or their teams) are set apart at random within a square
// around a centre, at least a distance from each other, each on top of safe ground. The ground of chunks that are not
// loaded is looked at as they are saved or as they will be made (World.peekChunk), so the command may finish a little later.
import { command, javaFloat, javaFixed, type Cmd } from '../engine';
import { getEntities, type Selector, type WC } from '../selector';
import { F } from '../../../shared/stateinfo';
import type { Ent } from '../ents';
import { CmdError } from '../source';

const f = Math.fround;
interface Pos { x: number; z: number }
/** the chunks looked at so far, and a chunk asked for by the search (it waits for it) */
type Want = [number, number];

/** Mth.nextDouble: a double in [min, max) (the bounds the other way about give max) */
const nextDouble = (min: number, max: number) => (min >= max ? min : Math.random() * (max - min) + min);

function* spread(c: Cmd, center: [number, number], spreadDist: number, maxRange: number, maxHeight: number, teams: boolean, ents: Ent[], cache: Map<string, Uint16Array | null>): Generator<Want, { count: number; distance: number } | string, void> {
  const g = c.g, info = g.info, minY = g.world.minY, buildTop = g.world.buildTop, motion = g.blocks.stateSet(g.worldgen.blockTags['minecraft:entities_can_teleport_to'] ?? []);
  const minX = center[0] - maxRange, minZ = center[1] - maxRange, maxX = center[0] + maxRange, maxZ = center[1] + maxRange;
  // the block at a position, once its chunk is known (yields until it is)
  function* state(x: number, y: number, z: number): Generator<Want, number, void> {
    if (y < minY || y >= buildTop) return 0;
    const cx = x >> 4, cz = z >> 4, k = cx + ',' + cz;
    while (!cache.has(k)) yield [cx, cz];
    const b = cache.get(k); if (!b) return 0;
    return b[((y + 64) * 16 + (z & 15)) * 16 + (x & 15)];
  }
  const air = (s: number) => s === 0 || (info.flags[s] & F.AIR) !== 0;
  /** Position.getSpawnY: from above the height limit down, the first block with two of air over it */
  function* spawnY(p: Pos): Generator<Want, number, void> {
    const bx = Math.floor(p.x), bz = Math.floor(p.z); let y = maxHeight + 1;
    let air2 = air(yield* state(bx, y, bz)); y--;
    let air1 = air(yield* state(bx, y, bz));
    while (y > minY) {
      y--;
      const cur = air(yield* state(bx, y, bz));
      if (!cur && air1 && air2) return y + 1;
      air2 = air1; air1 = cur;
    }
    return maxHeight + 1;
  }
  /** Position.isSafe: below the height, not a liquid, something one can be teleported onto */
  function* safe(p: Pos): Generator<Want, boolean, void> {
    const y = (yield* spawnY(p)) - 1, s = yield* state(Math.floor(p.x), y, Math.floor(p.z));
    return y < maxHeight && !(info.flags[s] & F.LIQUID) && motion[s] === 1;
  }
  const dist = (a: Pos, b: Pos) => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);
  const randomize = (p: Pos) => { p.x = nextDouble(minX, maxX); p.z = nextDouble(minZ, maxZ); };
  // getNumberOfTeams: the players' teams (none counting as one), every other entity counting as no team
  const teamOf = (e: Ent) => (e.isPlayer ? g.scoreboard.teamOf(e, g.playerName) ?? null : null);
  const count = teams ? new Set(ents.map(teamOf)).size : ents.length;
  const positions: Pos[] = [];
  for (let i = 0; i < count; i++) { const p = { x: 0, z: 0 }; randomize(p); positions.push(p); }
  // spreadPositions: push apart whatever is too close, keep inside the square, until all are apart and safe
  let collisions = true, minDistance = f(3.4028235e38), iteration = 0;
  for (; iteration < 10000 && collisions; iteration++) {
    collisions = false; minDistance = f(3.4028235e38);
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i]; let n = 0; const avg = { x: 0, z: 0 };
      for (let j = 0; j < positions.length; j++) {
        if (i === j) continue;
        const q = positions[j], d = dist(p, q);
        minDistance = Math.min(d, minDistance);
        if (d < spreadDist) { n++; avg.x += q.x - p.x; avg.z += q.z - p.z; }
      }
      if (n > 0) {
        avg.x /= n; avg.z /= n;
        const len = Math.sqrt(avg.x * avg.x + avg.z * avg.z);
        if (len > 0) { avg.x /= len; avg.z /= len; p.x -= avg.x; p.z -= avg.z; } else randomize(p);
        collisions = true;
      }
      // Position.clamp
      let changed = false;
      if (p.x < minX) { p.x = minX; changed = true; } else if (p.x > maxX) { p.x = maxX; changed = true; }
      if (p.z < minZ) { p.z = minZ; changed = true; } else if (p.z > maxZ) { p.z = maxZ; changed = true; }
      if (changed) collisions = true;
    }
    if (!collisions) for (const p of positions) if (!(yield* safe(p))) { randomize(p); collisions = true; }
  }
  if (minDistance === f(3.4028235e38)) minDistance = 0;
  if (iteration >= 10000) return c.tr(teams ? 'commands.spreadplayers.failed.teams' : 'commands.spreadplayers.failed.entities', positions.length, javaFloat(center[0]), javaFloat(center[1]), javaFixed(minDistance, 2));
  // setPlayerPositions: each in the middle of its block, on its ground; the average distance to the nearest other
  let avgDistance = 0, at = 0;
  const byTeam = new Map<string | null, Pos>();
  for (const e of ents) {
    let p: Pos;
    if (teams) { const t = teamOf(e); if (!byTeam.has(t)) byTeam.set(t, positions[at++]); p = byTeam.get(t)!; } else p = positions[at++];
    const y = yield* spawnY(p);
    e.teleport(Math.floor(p.x) + 0.5, y, Math.floor(p.z) + 0.5, e.yaw, e.pitch);
    let closest = Number.MAX_VALUE;
    for (const q of positions) if (p !== q) closest = Math.min(dist(p, q), closest);
    avgDistance += closest;
  }
  return { count: positions.length, distance: ents.length < 2 ? 0 : avgDistance / ents.length };
}

function spreadPlayers(c: Cmd, maxHeight: number, teams: boolean): number {
  const g = c.g, minY = g.world.minY;
  // (Vec2Argument.getVec2: the centre as floats)
  const [wx, wz] = c.get<[WC, WC]>('center'), sp = c.src.pos;
  const center: [number, number] = [f(wx.rel ? sp[0] + wx.v : wx.v), f(wz.rel ? sp[2] + wz.v : wz.v)];
  const spreadDist = c.get<number>('spreadDistance'), maxRange = c.get<number>('maxRange'), ents = getEntities(c.get<Selector>('targets'), c.src);
  if (maxHeight < minY) throw c.fail('commands.spreadplayers.failed.invalid.height', maxHeight, minY);
  const cache = new Map<string, Uint16Array | null>(), w = g.world, src = c.src;
  const it = spread(c, center, spreadDist, maxRange, maxHeight, teams, ents, cache);
  const finish = (r: { count: number; distance: number } | string) => {
    if (typeof r === 'string') { src.sendFailure(r); return 0; }
    c.ok(teams ? 'commands.spreadplayers.success.teams' : 'commands.spreadplayers.success.entities', true, r.count, javaFloat(center[0]), javaFloat(center[1]), javaFixed(r.distance, 2));
    return r.count;
  };
  // what is loaded answers at once; the rest when its chunks have been looked at
  let r = it.next();
  while (!r.done) {
    const [cx, cz] = r.value, ch = w.get(cx, cz);
    if (!ch || !ch.blocks || !(ch.live || ch.stage === 2)) break;
    cache.set(cx + ',' + cz, ch.blocks); r = it.next();
  }
  if (r.done) {
    if (typeof r.value === 'string') throw new CmdError(r.value);
    return finish(r.value);
  }
  void (async () => {
    let s: IteratorResult<Want, { count: number; distance: number } | string> = r;
    while (!s.done) {
      const [cx, cz] = s.value;
      cache.set(cx + ',' + cz, await w.peekChunk(cx, cz));
      if (g.world !== w) return;
      s = it.next();
    }
    finish(s.value);
  })();
  return teams ? new Set(ents.map((e) => (e.isPlayer ? g.scoreboard.teamOf(e, g.playerName) ?? null : null))).size : ents.length;
}
command('spreadplayers center spreadDistance maxRange respectTeams targets', (c) => spreadPlayers(c, c.g.world.buildTop, c.get<boolean>('respectTeams')));
command('spreadplayers center spreadDistance maxRange under maxHeight respectTeams targets', (c) => spreadPlayers(c, c.get<number>('maxHeight'), c.get<boolean>('respectTeams')));
