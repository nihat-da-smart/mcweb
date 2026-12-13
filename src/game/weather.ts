// Weather: ServerLevel.advanceWeatherCycle with its WeatherData, the rain and thunder levels, Level.isRainingAt, lightning
// (ServerLevel.tickThunder, findLightningTargetAround, LightningBolt) and the client side of it: the rain and snow columns
// (WeatherEffectRenderer), splashes and the sound of rain (ClientLevel.tickWeatherEffects), the bolt (LightningBoltRenderer)
// and the flash of the sky.
import { CopperGolem } from './mobs/coppergolem';
import type { Game } from '../engine/game';
import type { Chunk } from '../engine/world';
import { DynBatch, lightWord } from '../engine/dynamic';
import { LegacyRandom } from '../gen/random';
import { MIN_Y, HEIGHT } from '../gen/chunkgen';
import { F } from '../shared/stateinfo';

const f = Math.fround;
/** IntProviders of ServerLevel: how long clear spells, rain and thunder last (UniformInt) */
export const RAIN_DELAY: [number, number] = [12000, 180000], RAIN_DURATION: [number, number] = [12000, 24000];
export const THUNDER_DELAY: [number, number] = [12000, 180000], THUNDER_DURATION: [number, number] = [3600, 15600];
export const sample = (p: [number, number]) => p[0] + Math.floor(Math.random() * (p[1] - p[0] + 1));
/** Biome.Precipitation */
export const NONE = 0, RAIN = 1, SNOW = 2;
/** the weather radius option (3 to 10 blocks): how far around the camera the rain falls and splashes */
const radiusOf = (g: { options: { weatherRadius: number } }) => Math.min(10, Math.max(3, Math.trunc(g.options.weatherRadius)));
const randomLong = () => BigInt.asIntN(64, (BigInt(Math.floor(Math.random() * 0x100000000)) << 32n) | BigInt(Math.floor(Math.random() * 0x100000000)));

interface Bolt {
  x: number; y: number; z: number; life: number; seed: bigint; flashes: number; visualOnly: boolean; dead: boolean;
  /** LightningBolt.blocksSetOnFire, hitEntities and cause (the player whose channeling called it down) */
  fires: number; hit: Set<unknown>; cause: boolean;
}

export class Weather {
  // WeatherData
  clearTime = 0; rainTime = 0; thunderTime = 0; raining = false; thundering = false;
  rainLevel = 0; oRainLevel = 0; thunderLevel = 0; oThunderLevel = 0;
  bolts: Bolt[] = [];
  /** ClientLevel.skyFlashTime */
  skyFlash = 0;
  /** AtmosphericFogEnvironment.rainFogMultiplier */
  rainFog = 0;
  private rainSoundTime = 0;
  private heights = new WeakMap<Chunk, { rev: number; h: Int16Array }>();
  private motion: Uint8Array;
  /** the columns of the last frame (WeatherEffectRenderer.columnSizeX and Z) */
  private sizeX = new Float32Array(1024); private sizeZ = new Float32Array(1024);
  rainBatch = new DynBatch(); snowBatch = new DynBatch(); boltBatch = new DynBatch();
  /** SingleThreadedRandomSource: the same generator as java.util.Random */
  private colRandom = new LegacyRandom(0n); private tickRandom = new LegacyRandom(0n);
  constructor(private g: Game) {
    this.motion = g.sim.rules.tag('blocks_motion_in_heightmap');
    for (let z = 0; z < 32; z++) for (let x = 0; x < 32; x++) {
      const dx = x - 16, dz = z - 16, d = f(Math.sqrt(dx * dx + dz * dz));
      this.sizeX[z * 32 + x] = f(-dz / d); this.sizeZ[z * 32 + x] = f(dx / d);
    }
  }

  // ---------------- levels (Level.getRainLevel, getThunderLevel, isRaining, isThundering)
  /** ServerLevel.canHaveWeather: only the overworld (the cycle goes on there while the player is elsewhere) */
  private here(): boolean { return this.g.dim === 'minecraft:overworld'; }
  rain(a: number): number { return this.here() ? f(this.oRainLevel + f(a * f(this.rainLevel - this.oRainLevel))) : 0; }
  thunder(a: number): number { return this.here() ? f(f(this.oThunderLevel + f(a * f(this.thunderLevel - this.oThunderLevel))) * this.rain(a)) : 0; }
  isRaining(): boolean { return this.rain(1) > 0.2; }
  isThundering(): boolean { return this.thunder(1) > 0.9; }
  /** the weather command (ServerLevel.setWeatherParameters) */
  set(clearTime: number, weatherTime: number, raining: boolean, thundering: boolean) {
    this.clearTime = clearTime; this.rainTime = weatherTime; this.thunderTime = weatherTime; this.raining = raining; this.thundering = thundering;
  }
  /** ServerLevel.resetWeatherCycle: after a night slept through */
  reset() { this.rainTime = 0; this.raining = false; this.thunderTime = 0; this.thundering = false; }

  // ---------------- the world as the weather sees it
  /** Heightmap MOTION_BLOCKING: the first y above the highest block that blocks motion or holds a fluid */
  height(x: number, z: number): number {
    const c = this.g.world.at(x, z); if (!c || !c.blocks) return MIN_Y;
    let e = this.heights.get(c);
    if (!e || e.rev !== c.rev) {
      const h = new Int16Array(256), b = c.blocks, motion = this.motion, fl = this.g.info.fluid;
      for (let i = 0; i < 256; i++) { let y = HEIGHT - 1; for (; y >= 0; y--) { const s = b[y * 256 + i]; if (s !== 0 && (motion[s] || (fl[s] & 3))) break; } h[i] = y + 1 + MIN_Y; }
      e = { rev: c.rev, h }; this.heights.set(c, e);
    }
    return e.h[(z & 15) * 16 + (x & 15)];
  }
  /** LevelReader.canSeeSky: full sky light */
  canSeeSky(x: number, y: number, z: number): boolean { const l = this.g.world.getLight(x, y, z); return l < 0 || l >> 4 >= 15; }
  /** Level.isRainingAt: rain (not snow) falls on this block */
  rainingAt(x: number, y: number, z: number): boolean {
    if (!this.isRaining() || !this.canSeeSky(x, y, z) || this.height(x, z) > y) return false;
    return this.g.precipitationAt(x, y, z) === RAIN;
  }
  /** Level.precipitationAt is not NONE: rain or snow falls on this block */
  precipitating(x: number, y: number, z: number): boolean {
    if (!this.isRaining() || !this.canSeeSky(x, y, z) || this.height(x, z) > y) return false;
    return this.g.precipitationAt(x, y, z) !== NONE;
  }
  /** Entity.isInRain for a box standing at (x, y, z) with its top at `top` */
  inRain(x: number, y: number, z: number, top: number): boolean {
    const bx = Math.floor(x), bz = Math.floor(z);
    return this.rainingAt(bx, Math.floor(y), bz) || this.rainingAt(bx, Math.floor(top), bz);
  }

  // ---------------- the server side, once a game tick
  /** ServerLevel.advanceWeatherCycle */
  tick() {
    const g = this.g;
    if (g.rules.advanceWeather) {
      let clear = this.clearTime, thunderTime = this.thunderTime, rainTime = this.rainTime, thundering = this.thundering, raining = this.raining;
      if (clear > 0) { clear--; thunderTime = thundering ? 0 : 1; rainTime = raining ? 0 : 1; thundering = false; raining = false; }
      else {
        if (thunderTime > 0) { if (--thunderTime === 0) thundering = !thundering; }
        else thunderTime = sample(thundering ? THUNDER_DURATION : THUNDER_DELAY);
        if (rainTime > 0) { if (--rainTime === 0) raining = !raining; }
        else rainTime = sample(raining ? RAIN_DURATION : RAIN_DELAY);
      }
      this.thunderTime = thunderTime; this.rainTime = rainTime; this.clearTime = clear; this.thundering = thundering; this.raining = raining;
    }
    this.oThunderLevel = this.thunderLevel;
    this.thunderLevel = Math.min(Math.max(f(this.thunderLevel + (this.thundering ? 0.01 : -0.01)), 0), 1);
    this.oRainLevel = this.rainLevel;
    this.rainLevel = Math.min(Math.max(f(this.rainLevel + (this.raining ? 0.01 : -0.01)), 0), 1);
  }
  /** ServerLevel.tickThunder for every chunk within the simulation distance: one strike in a hundred thousand ticks each */
  tickThunder() {
    if (!this.isRaining() || !this.isThundering()) return;
    const g = this.g, p = g.player, r = g.simulationDistance, pcx = Math.floor(p.x) >> 4, pcz = Math.floor(p.z) >> 4;
    for (let cx = pcx - r; cx <= pcx + r; cx++) for (let cz = pcz - r; cz <= pcz + r; cz++) {
      if (Math.floor(Math.random() * 100000) !== 0 || !g.world.isLoaded(cx * 16, cz * 16)) continue;
      const pos = this.target(cx * 16 + Math.floor(Math.random() * 16), cz * 16 + Math.floor(Math.random() * 16));
      if (!this.rainingAt(pos[0], pos[1], pos[2])) continue;
      // a skeleton trap now and then (the regional difficulty in a hundred), never over a lightning rod: the bolt then burns nothing
      const trap = g.rules.spawnMobs && Math.random() < g.mobs.world.difficulty(pos[0], pos[2]) * 0.01 && !g.blocks.name(g.world.getState(pos[0], pos[1] - 1, pos[2])).endsWith('lightning_rod');
      if (trap) { const h = g.mobs.spawn('skeleton_horse', pos[0], pos[1], pos[2], false, undefined, undefined, 'event'); if (h) { h.data.trap = true; h.age = 0; } }
      this.strike(pos[0] + 0.5, pos[1], pos[2] + 0.5, trap);
    }
  }
  /** ServerLevel.findLightningTargetAround: a lightning rod within 128 blocks, else someone in the column under the open sky, else the ground */
  target(x: number, z: number): [number, number, number] {
    const g = this.g, cy = this.height(x, z);
    // findLightningRod: the nearest rod that is the top block of its column
    let best: number[] | null = null, bd = Infinity;
    for (const r of g.sim.redstone.rods.values()) {
      if (Math.abs(r[0] - x) > 128 || Math.abs(r[2] - z) > 128) continue;
      if (g.world.topY(r[0], r[2]) !== r[1]) continue;
      const d = (r[0] - x) ** 2 + (r[1] - cy) ** 2 + (r[2] - z) ** 2; if (d < bd) { bd = d; best = r; }
    }
    if (best) return [best[0], best[1] + 1, best[2]];
    // living things in the column, three blocks around, that can see the sky
    const q = [x - 3, cy - 3, z - 3, x + 4, 320 + 4, z + 4], hit = (b: number[]) => b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2];
    const found: [number, number, number][] = [];
    const sv = g.survival, p = g.player;
    if (!sv.dead && !sv.spectator && hit(p.box()) && this.canSeeSky(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))) found.push([Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)]);
    for (const m of g.mobs.list) if (m.alive && hit(m.box()) && this.canSeeSky(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z))) found.push([Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)]);
    if (found.length) return found[Math.floor(Math.random() * found.length)];
    return [x, cy, z];
  }
  /** a lightning bolt comes down at a position (LightningBolt; also the summon command) */
  strike(x: number, y: number, z: number, visualOnly = false, cause = false) {
    this.bolts.push({ x, y, z, life: 2, seed: randomLong(), flashes: Math.floor(Math.random() * 3) + 1, visualOnly, dead: false, fires: 0, hit: new Set(), cause });
  }
  /** LightningBolt.tick, for the bolts in the world (ticked with the entities) */
  tickBolts() {
    const g = this.g;
    for (const b of this.bolts) {
      if (b.life === 2) {
        // the thunder is heard everywhere (volume 10000), the strike nearby
        g.sounds.play('entity.lightning_bolt.thunder', 10000, 0.8 + Math.random() * 0.2, [b.x, b.y, b.z]);
        g.sounds.play('entity.lightning_bolt.impact', 2, 0.5 + Math.random() * 0.2, [b.x, b.y, b.z]);
        // on Normal and Hard four more fires around; a rod it hits gives a signal
        if (g.difficulty >= 2) this.spawnFire(b, 4);
        const sx = Math.floor(b.x), sy = Math.floor(b.y - 1.0e-6), sz = Math.floor(b.z);
        g.sim.redstone.rodStruck(sx, sy, sz);
        this.clearCopper(sx, sy, sz);
        // GameEvent.LIGHTNING_STRIKE
        if (!b.visualOnly) g.vibes.post('lightning_strike', b.x, b.y, b.z, null);
      }
      b.life--;
      if (b.life < 0) {
        if (b.flashes === 0) { this.struck(b); b.dead = true; continue; }
        if (b.life < -Math.floor(Math.random() * 10)) { b.flashes--; b.life = 1; b.seed = randomLong(); this.spawnFire(b, 0); }
      }
      if (b.life >= 0) { this.skyFlash = 2; if (!b.visualOnly) this.hitEntities(b); }
    }
    if (this.bolts.some((b) => b.dead)) this.bolts = this.bolts.filter((b) => !b.dead);
  }
  /**
   * LightningBolt.clearCopperOnLightningStrike: struck copper (or waxed copper) is made new again, and three to five walks of
   * one to eight steps go out from it; each step finds copper among ten random blocks around and takes it back a stage, with
   * sparks on its faces (level event 3002)
   */
  private clearCopper(x: number, y: number, z: number) {
    const sim = this.g.sim, cu = sim.copper, r = sim.random, s = sim.get(x, y, z), weathering = cu.ageOf(s) >= 0;
    if (!weathering && !cu.waxed(s)) return;
    if (weathering) { const ns = cu.firstState(s); if (ns >= 0) sim.setBlock(x, y, z, ns, 3); }
    // BlockPos.randomInCube: ten tries in the cube one block around
    const step = (p: number[]): number[] | null => {
      for (let i = 0; i < 10; i++) {
        const cx = p[0] - 1 + r.nextIntB(3), cy = p[1] - 1 + r.nextIntB(3), cz = p[2] - 1 + r.nextIntB(3), st = sim.get(cx, cy, cz);
        if (cu.ageOf(st) < 0) continue;
        const prev = cu.prevState(st); if (prev >= 0) sim.setBlock(cx, cy, cz, prev, 3);
        sim.event(3002, cx, cy, cz, -1);
        return [cx, cy, cz];
      }
      return null;
    };
    const strikes = r.nextIntB(3) + 3;
    for (let k = 0; k < strikes; k++) {
      const steps = r.nextIntB(8) + 1; let p: number[] | null = [x, y, z];
      for (let i = 0; i < steps && p; i++) p = step(p);
    }
  }
  /** ParticleUtils.spawnParticlesAlongAxis: electric sparks along a lightning rod (axis 0 x, 1 y, 2 z) */
  sparks(x: number, y: number, z: number, axis: number, min: number, max: number) {
    const fx = this.g.effects, R = () => Math.random() * 2 - 1, n = min + Math.floor(Math.random() * (max - min + 1));
    for (let i = 0; i < n; i++) {
      const px = x + 0.5 + R() * (axis === 0 ? 0.5 : 0.125), py = y + 0.5 + R() * (axis === 1 ? 0.5 : 0.125), pz = z + 0.5 + R() * (axis === 2 ? 0.5 : 0.125);
      fx.spawn('electric_spark', px, py, pz, axis === 0 ? R() : 0, axis === 1 ? R() : 0, axis === 2 ? R() : 0);
    }
  }
  /** LightningBolt.spawnFire */
  private spawnFire(b: Bolt, extra: number) {
    const sim = this.g.sim, x = Math.floor(b.x), y = Math.floor(b.y), z = Math.floor(b.z);
    if (b.visualOnly || !sim.fire.canSpread(x, y, z)) return;
    const light = (tx: number, ty: number, tz: number) => {
      const st = sim.fire.stateAt(tx, ty, tz);
      if ((sim.info.flags[sim.get(tx, ty, tz)] & F.AIR) && sim.rules.canSurvive(st, tx, ty, tz, sim)) { sim.setBlock(tx, ty, tz, st, 3); b.fires++; }
    };
    light(x, y, z);
    for (let i = 0; i < extra; i++) { const dx = Math.floor(Math.random() * 3) - 1, dy = Math.floor(Math.random() * 3) - 1, dz = Math.floor(Math.random() * 3) - 1; light(x + dx, y + dy, z + dz); }
  }
  /** Entity.thunderHit for everything alive within three blocks (and six up): set alight, hurt; creepers are charged */
  private hitEntities(b: Bolt) {
    const g = this.g, sv = g.survival, p = g.player, q = [b.x - 3, b.y - 3, b.z - 3, b.x + 3, b.y + 9, b.z + 3];
    const hit = (bb: number[]) => bb[0] < q[3] && bb[3] > q[0] && bb[1] < q[4] && bb[4] > q[1] && bb[2] < q[5] && bb[5] > q[2];
    // one tick more of fire (whoever does not burn already is not set alight by this: Entity.getFireImmuneTicks is 0, a
    // player's 20 keeps the count below zero; the fires the bolt lights do that) and five points of damage
    const struck: unknown[] = [];
    if (!sv.dead && !sv.spectator && hit(p.box())) { if (sv.fireTicks > 0) sv.fireTicks++; sv.hurt('lightning_bolt', 5, null); struck.push(p); }
    for (const m of [...g.mobs.list]) {
      if (!m.alive || m.removed || !hit(m.box())) continue;
      struck.push(m);
      // Villager.thunderHit: a villager struck by lightning becomes a witch
      if (m.def.type === 'villager') { (m as any).releaseAllPois?.(); const w = g.mobs.convert(m, 'witch', undefined, false); if (w) { w.data.persistent = true; continue; } }
      // Pig.thunderHit: a pig becomes a zombified piglin, with a golden sword if its hand was empty, that never despawns
      if (m.def.type === 'pig') { const z = g.mobs.convert(m, 'zombified_piglin', undefined, false, true); if (z) { z.hand = 'golden_sword'; z.data.persistent = true; continue; } }
      // Turtle.thunderHit: lightning kills a turtle outright (its loot table gives a bowl for that)
      if (m.def.type === 'turtle') { m.hurt('lightning_bolt', 3.4e38, null); continue; }
      m.fireTicks++; m.hurt('lightning_bolt', 5, null);
      if (m.def.type === 'creeper') m.data.powered = true;
      // CopperGolem.thunderHit: once for each bolt a stage of weathering comes off
      if (m instanceof CopperGolem) m.thunderHit(b);
      // MushroomCow.thunderHit: once per bolt it changes colour
      if (m.def.type === 'mooshroom' && (m as any).lastBolt !== b) { (m as any).lastBolt = b; m.data.variant = m.data.variant === 'brown' ? 'red' : 'brown'; m.playSound('entity.mooshroom.convert', 2, 1); }
    }
    for (const e of sv.entities.items) if (!e.dead && hit([e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125])) sv.entities.hurt(e, 5);
    for (const c of g.carts.carts.list) if (!c.dead && hit(g.carts.carts.box(c))) g.carts.carts.hurt(c, 5, false);
    // Entity.thunderHit: a boat catches fire and takes the bolt's five points
    for (const b of g.boats.boats.list.slice()) if (!b.dead && hit(g.boats.boats.box(b))) { b.fire = b.fire > 0 ? b.fire + 1 : 160; g.boats.boats.hurt(b, 5, false, null); }
    // Cushion.thunderHit: it breaks
    for (const c of g.cushions.list.slice()) if (!c.removed && hit(g.cushions.box(c))) g.cushions.struck(c);
    for (const e of struck) b.hit.add(e);
    // CHANNELED_LIGHTNING for the player whose trident called it, with what it struck this time
    if (b.cause) g.advancements.channeledLightning(struck.map((e) => g.advancements.ent(e)).filter((e): e is NonNullable<typeof e> => !!e));
  }
  /** LightningBolt.tick when it is over: LIGHTNING_STRIKE for a player within 256 blocks, with the living things around it that it missed */
  private struck(b: Bolt) {
    const g = this.g, p = g.player, adv = g.advancements;
    if (b.visualOnly || (p.x - b.x) ** 2 + (p.y - b.y) ** 2 + (p.z - b.z) ** 2 >= 256 * 256) return;
    const q = [b.x - 15, b.y - 15, b.z - 15, b.x + 15, b.y + 21, b.z + 15], near = (bb: number[]) => bb[0] < q[3] && bb[3] > q[0] && bb[1] < q[4] && bb[4] > q[1] && bb[2] < q[5] && bb[5] > q[2];
    const bystanders = g.mobs.list.filter((m) => m.alive && !b.hit.has(m) && near(m.box())).map((m) => adv.mobEnt(m));
    const hits = [...b.hit].map((e) => adv.ent(e)).filter((e): e is NonNullable<typeof e> => !!e);
    adv.lightningStrike({ type: 'lightning_bolt', x: b.x, y: b.y, z: b.z, lightning: { fires: b.fires, hit: hits } }, bystanders);
  }

  // ---------------- the client side
  /** ClientLevel.tick: the flash fades; then tickWeatherEffects: splashes where the rain lands, and its sound */
  clientTick(cx: number, cy: number, cz: number) {
    if (this.skyFlash > 0) this.skyFlash--;
    const g = this.g, rain = this.rain(1); if (rain <= 0) return;
    // (ClientLevel.tickWeatherEffects: half as many splashes with Decreased particles, and none with Minimal, though the rain
    // is still heard)
    const RADIUS = radiusOf(g), status = g.effects.particleStatus;
    const r = this.tickRandom, d = 2 * RADIUS + 1, n = Math.trunc(Math.trunc(f(f(f(0.225) * (d * d)) * rain) * rain) / (status === 'decreased' ? 2 : 1));
    r.setSeed(BigInt.asIntN(64, BigInt(g.gameTime) * 312987231n));
    const bx = Math.floor(cx), by = Math.floor(cy), bz = Math.floor(cz), info = g.info, w = g.world;
    let soundAt: number[] | null = null;
    for (let i = 0; i < n; i++) {
      const x = bx + r.nextIntB(d) - RADIUS, z = bz + r.nextIntB(d) - RADIUS, hy = this.height(x, z);
      if (hy <= MIN_Y || hy > by + 10 || hy < by - 10 || g.precipitationAt(x, hy, z) !== RAIN) continue;
      const py = hy - 1; soundAt = [x, py, z];
      if (status === 'minimal') break;
      // where the drop lands: the top of the collision shape or of the fluid in that block
      const fx = r.nextDouble(), fz = r.nextDouble(), s = w.getState(x, py, z), name = g.blocks.name(s);
      let top = 0; const sh = info.shapes[info.collision[s]];
      for (let k = 0; k < sh.length; k += 6) if (fx >= sh[k] && fx <= sh[k + 3] && fz >= sh[k + 2] && fz <= sh[k + 5]) top = Math.max(top, sh[k + 4]);
      const kind = info.fluid[s] & 3; if (kind) top = Math.max(top, g.player.fluidHeightAt(x, py, z, kind));
      const smoke = kind === 2 || name === 'magma_block' || (info.isA(name, 'CampfireBlock') && g.blocks.get(s, 'lit') === 'true');
      g.effects.spawn(smoke ? 'smoke' : 'rain', x + fx, py + top, z + fz, 0, 0, 0);
    }
    if (soundAt && r.nextIntB(3) < this.rainSoundTime++) {
      this.rainSoundTime = 0;
      const at: [number, number, number] = [soundAt[0] + 0.5, soundAt[1] + 0.5, soundAt[2] + 0.5];
      if (soundAt[1] > by + 1 && this.height(bx, bz) > Math.floor(cy)) g.sounds.play('weather.rain.above', 0.1, 0.5, at);
      else g.sounds.play('weather.rain', 0.2, 1.0, at);
    }
  }
  /** AtmosphericFogEnvironment.updateRainFogState: rain closes the fog in, less where the sky is hidden or it never rains */
  updateFog(cx: number, cy: number, cz: number, deltaTicks: number, partial: number) {
    const g = this.g, bx = Math.floor(cx), by = Math.floor(cy), bz = Math.floor(cz), l = g.world.getLight(bx, by, bz), sky = l < 0 ? 15 : l >> 4;
    const mult = Math.min(Math.max((sky - 8) / 7, 0), 1), target = this.rain(partial) * mult * (g.precipitationAt(bx, by, bz) !== NONE ? 1 : 0.5);
    this.rainFog += (target - this.rainFog) * deltaTicks * 0.2;
  }
  /** WeatherEffectRenderer.extractRenderState and prepareInstances: the columns of rain and snow around the camera, and the bolts */
  build(cx: number, cy: number, cz: number, partial: number) {
    const g = this.g, w = g.world, rain = this.rainBatch, snow = this.snowBatch;
    rain.reset(); snow.reset(); this.boltBatch.reset();
    for (const b of this.bolts) if (!b.dead) this.buildBolt(b, cx, cy, cz);
    const intensity = this.rain(partial); if (intensity <= 0) return;
    const RADIUS = radiusOf(g), bx = Math.floor(cx), by = Math.floor(cy), bz = Math.floor(cz), time = g.gameTime, wrapped = time & 131071, rsq = RADIUS * RADIUS;
    for (let z = bz - RADIUS; z <= bz + RADIUS; z++) for (let x = bx - RADIUS; x <= bx + RADIUS; x++) {
      const th = this.height(x, z), y0 = Math.max(by - RADIUS, th), y1 = Math.max(by + RADIUS, th);
      if (y1 - y0 === 0) continue;
      const prec = w.isLoaded(x, z) ? g.precipitationAt(x, by, z) : NONE; if (prec === NONE) continue;
      const idx = (z - bz + 16) * 32 + x - bx + 16, hx = this.sizeX[idx] / 2, hz = this.sizeZ[idx] / 2; if (!(hx === hx)) continue;
      const rnd = this.colRandom; rnd.setSeedInt((Math.imul(Math.imul(x, x), 3121) + Math.imul(x, 45238971)) ^ (Math.imul(Math.imul(z, z), 418711) + Math.imul(z, 13761)));
      let light = w.getLight(x, Math.max(by, th), z); if (light < 0) light = 0xf0;
      let u = 0, v: number, out: DynBatch, maxAlpha: number;
      if (prec === RAIN) {
        const offs = (Math.imul(Math.imul(x, x), 3121) + Math.imul(x, 45238971) + Math.imul(Math.imul(z, z), 418711) + Math.imul(z, 13761)) & 255, speed = f(3 + rnd.nextFloat());
        v = f(f(f(-f(wrapped + offs + partial)) / 32) * speed) % 32; out = rain; maxAlpha = 1;
      } else {
        const t = f(wrapped + partial);
        u = f(rnd.nextDouble() + f(f(t * f(0.01)) * f(rnd.nextGaussian())));
        v = f(f(-f((time & 511) + partial) / 512) + f(rnd.nextDouble() + f(f(t * f(rnd.nextGaussian())) * f(0.001))));
        // snow is drawn a little brighter
        light = ((((light >> 4) * 3 + 15) >> 2) << 4) | (((light & 15) * 3 + 15) >> 2); out = snow; maxAlpha = 0.8;
      }
      const rx = x + 0.5 - cx, rz = z + 0.5 - cz, dsq = rx * rx + rz * rz, alpha = (maxAlpha + Math.min(dsq / rsq, 1) * (0.5 - maxAlpha)) * intensity;
      const col = ((Math.max(0, Math.min(255, Math.floor(alpha * 255))) << 24) | 0xffffff) >>> 0, lw = lightWord(light);
      const X0 = rx - hx, X1 = rx + hx, Z0 = rz - hz, Z1 = rz + hz, Y1 = y1 - cy, Y0 = y0 - cy, v0 = y0 * 0.25 + v, v1 = y1 * 0.25 + v;
      const P = [[X0, Y1, Z0, u, v0], [X1, Y1, Z1, u + 1, v0], [X1, Y0, Z1, u + 1, v1], [X0, Y0, Z0, u, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) out.vert(P[k][0], P[k][1], P[k][2], P[k][3], P[k][4], col, lw);
    }
  }
  /** LightningBoltRenderer.submit: four layers of a jagged trunk with two branches, eight segments of sixteen blocks */
  private buildBolt(b: Bolt, cx: number, cy: number, cz: number) {
    const out = this.boltBatch, ox = b.x - cx, oy = b.y - cy, oz = b.z - cz;
    const xs = new Float32Array(8), zs = new Float32Array(8); let xo = 0, zo = 0;
    const r0 = new LegacyRandom(b.seed);
    for (let i = 7; i >= 0; i--) { xs[i] = xo; zs[i] = zo; xo += r0.nextIntB(11) - 5; zo += r0.nextIntB(11) - 5; }
    const col = ((Math.floor(0.3 * 255) << 24) | (Math.floor(0.5 * 255) << 16) | (Math.floor(0.45 * 255) << 8) | Math.floor(0.45 * 255)) >>> 0, lw = lightWord(0xff);
    const quad = (sx: number, sz: number, ex: number, ez: number, seg: number, top: number, bot: number, rxp: boolean, rzp: boolean, lxp: boolean, lzp: boolean) => {
      const P = [
        [sx + (rxp ? bot : -bot), seg * 16, sz + (rzp ? bot : -bot)], [ex + (rxp ? top : -top), (seg + 1) * 16, ez + (rzp ? top : -top)],
        [ex + (lxp ? top : -top), (seg + 1) * 16, ez + (lzp ? top : -top)], [sx + (lxp ? bot : -bot), seg * 16, sz + (lzp ? bot : -bot)],
      ];
      for (const k of [0, 1, 2, 0, 2, 3]) out.vert(ox + P[k][0], oy + P[k][1], oz + P[k][2], 0.5, 0.5, col, lw);
    };
    for (let layer = 0; layer < 4; layer++) {
      const r = new LegacyRandom(b.seed);
      for (let branch = 0; branch < 3; branch++) {
        const trunk = branch === 0, start = 7 - branch, end = trunk ? 0 : start - 3 + 1;
        let sx = xs[start] - xo, sz = zs[start] - zo;
        for (let seg = start; seg >= end; seg--) {
          const ex = sx, ez = sz;
          if (trunk) { sx += r.nextIntB(11) - 5; sz += r.nextIntB(11) - 5; } else { sx += r.nextIntB(31) - 15; sz += r.nextIntB(31) - 15; }
          let top = 0.1 + layer * 0.2, bot = top;
          if (trunk) { top *= seg * 0.1 + 1; bot *= (seg - 1) * 0.1 + 1; }
          quad(sx, sz, ex, ez, seg, top, bot, false, false, true, false);
          quad(sx, sz, ex, ez, seg, top, bot, true, false, true, true);
          quad(sx, sz, ex, ez, seg, top, bot, true, true, false, true);
          quad(sx, sz, ex, ez, seg, top, bot, false, true, false, false);
        }
      }
    }
  }

  // ---------------- saving (WeatherData; the levels start where the weather is, as ServerLevel does)
  save() { return { clear: this.clearTime, rain: this.rainTime, thunder: this.thunderTime, raining: this.raining, thundering: this.thundering }; }
  load(o: any) {
    if (!o || typeof o !== 'object') return;
    this.clearTime = +o.clear || 0; this.rainTime = +o.rain || 0; this.thunderTime = +o.thunder || 0; this.raining = !!o.raining; this.thundering = !!o.thundering;
    this.rainLevel = this.oRainLevel = this.raining ? 1 : 0; this.thunderLevel = this.oThunderLevel = this.thundering ? 1 : 0;
  }
  clear() { this.bolts.length = 0; this.skyFlash = 0; this.rainFog = 0; }
}
