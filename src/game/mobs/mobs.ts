// All mobs of the world: ticking, spawning at chunk generation (NaturalSpawner.spawnMobsForChunkGeneration), the player's
// attacks and interactions, saving. Mobs in chunks that are not loaded stay in the list and simply wait.
import type { Game } from '../../engine/game';
import { F } from '../../shared/stateinfo';
import { LegacyRandom, WorldgenRandom } from '../../gen/random';
import type { ItemStack } from '../items';
import { Mob, MobDef, MobWorld, PlayerRef } from './entity';
import { pathTypes } from './path';
import { noCollision } from './physics';
import { species, SHEEP_COLORS } from './species';

const MIN_Y = -64;
export class Mobs {
  list: Mob[] = []; defs: Record<string, MobDef>; world: MobWorld;
  private player: PlayerRef = { x: 0, y: 0, z: 0, eyeY: 0, yaw: 0, pitch: 0, alive: true, creative: false, held: null, offhand: null };
  private noLeaves: Uint8Array; private spawnable: Uint8Array; private coldBiomes: Set<string>; private warmBiomes: Set<string>;
  /** Player.attackStrengthTicker: ticks since the last swing */
  attackTicker = 100;
  constructor(private game: Game) {
    const g = game, b = g.blocks, info = g.info, tags = g.worldgen.blockTags, sv = () => g.survival;
    this.noLeaves = b.stateSet(tags['minecraft:blocks_motion_in_heightmap_no_leaves'] ?? []);
    this.spawnable = b.stateSet(tags['minecraft:animals_spawnable_on'] ?? []);
    const bt = g.worldgen.biomeTags ?? {}, set = (t: string) => new Set<string>((bt['minecraft:' + t] ?? []).map((n: string) => n.replace('minecraft:', '')));
    this.coldBiomes = set('spawns_cold_variant_farm_animals'); this.warmBiomes = set('spawns_warm_variant_farm_animals');
    const self = this;
    this.world = {
      blocks: b, info, fluids: g.player, types: pathTypes(b, info, tags), minY: MIN_Y,
      getState: (x, y, z) => g.world.getState(x, y, z), isLoaded: (x, z) => g.world.isLoaded(x, z), getLight: (x, y, z) => g.world.getLight(x, y, z),
      skyDarken: () => Math.trunc(15 - (g.env.get('gameplay/sky_light_level', 1) as number)), gameTime: () => g.gameTime,
      get player() { return self.player; }, get mobs() { return self.list; },
      sound: (name, x, y, z, volume, pitch) => { if (name) g.sounds.play(name, volume, pitch, [x, y, z]); },
      inTag: (item, tag) => !!item && sv().items.inTag(item, tag),
      loot: (table, mob) => sv().loot.table(table, { state: 0, x: Math.floor(mob.x), y: Math.floor(mob.y), z: Math.floor(mob.z), tool: sv().inv.held, entity: true, byPlayer: mob.lastDamageType === 'player', mob: { onFire: mob.fireTicks > 0, baby: mob.baby, sheared: !!mob.data.sheared, components: self.components(mob) } }),
      spawnItem: (x, y, z, stack) => { sv().entities.spawn(x, y, z, stack); },
      giveXp: (n) => sv().giveXp(n),
      // particle sprites (poof, hearts, critical hits) are not drawn yet
      particle: () => {},
      spawn: (type, x, y, z, baby) => this.spawn(type, x, y, z, baby),
      hurtPlayer: (type, amount) => { sv().hurt(type, amount); },
    };
    this.defs = species({
      eatBlock: (x, y, z, grassBlock) => {
        const sim = g.sim;
        if (grassBlock) { sim.event(2001, x, y, z, b.id('grass_block')); sim.setBlock(x, y, z, b.id('dirt'), 2); } else sim.destroyBlock(x, y, z, false);
      },
    });
  }
  /** data components that loot tables test (variant, wool colour) */
  private components(m: Mob): Record<string, string> {
    const c: Record<string, string> = {};
    if (m.data.variant) c[m.def.type + '/variant'] = m.data.variant;
    if (m.data.color) c['sheep/color'] = m.data.color;
    return c;
  }
  clear() { this.list = []; }
  /** climate of the farm animal variants at a position */
  private climate(x: number, y: number, z: number): string {
    const w = this.game.world, name = (w.biomeNames[w.biomeQuart(x >> 2, y >> 2, z >> 2)] ?? '').replace('minecraft:', '');
    return this.coldBiomes.has(name) ? 'cold' : this.warmBiomes.has(name) ? 'warm' : 'temperate';
  }
  spawn(type: string, x: number, y: number, z: number, baby = false, yRot = Math.random() * 360): Mob | null {
    const def = this.defs[type]; if (!def) return null;
    const m = new Mob(this.world, def); m.setPos(x, y, z); m.setRot(yRot);
    if (baby) m.age = -24000;
    const climate = this.climate(Math.floor(x), Math.floor(y), Math.floor(z));
    if (type === 'sheep') {
      // SheepColorSpawnRules: the common colour of the climate, one in 500 of those is pink
      const list = SHEEP_COLORS[climate]; let r = Math.floor(Math.random() * 100), color = list[list.length - 1][0];
      for (const [c, wgt] of list) { r -= wgt; if (r < 0) { color = c; break; } }
      if (color === list[list.length - 1][0] && Math.floor(Math.random() * 500) === 0) color = 'pink';
      m.data.color = color;
    } else m.data.variant = climate;
    this.list.push(m);
    return m;
  }

  // ---------------- chunk generation spawns
  /** Heightmap MOTION_BLOCKING_NO_LEAVES: the first free y above the highest block that stops movement and is not leaves */
  private heightNoLeaves(x: number, z: number): number {
    const w = this.game.world, info = this.game.info;
    for (let y = w.topY(x, z); y >= MIN_Y; y--) { const s = w.getState(x, y, z); if (this.noLeaves[s] || (info.fluid[s] & 3)) return y + 1; }
    return MIN_Y;
  }
  /** NaturalSpawner.isValidEmptySpawnBlock */
  private emptySpawnBlock(s: number): boolean {
    const info = this.game.info;
    return !(info.flags[s] & F.FULL_COLLISION) && !(info.flags[s] & F.SIGNAL_SOURCE) && !(info.fluid[s] & 3) && !this.game.blocks.name(s).endsWith('rail');
  }
  /** runs once for every newly generated chunk, with the game's own random sequence for that chunk */
  spawnForChunk(cx: number, cz: number, seed: bigint) {
    const g = this.game, w = g.world, info = g.info, xo = cx << 4, zo = cz << 4;
    const biome = w.biomeNames[w.biomeQuart((xo + 8) >> 2, 319 >> 2, (zo + 8) >> 2)], def = g.worldgen.biomes[biome]?.attributes ?? {};
    const spawns: any[] = def['minecraft:gameplay/natural_mob_spawns']?.argument?.spawns_by_category?.creature ?? [];
    if (!spawns.length) return;
    const prob = def['minecraft:gameplay/creature_world_gen_spawn_probability']?.argument ?? def['minecraft:gameplay/creature_world_gen_spawn_probability'] ?? 0.1;
    const probability = typeof prob === 'number' ? prob : 0.1;
    const random = new WorldgenRandom(new LegacyRandom(0n)); random.setDecorationSeed(seed, xo, zo);
    let total = 0; for (const s of spawns) total += s.weight ?? 1;
    while (random.nextFloat() < probability) {
      let pick = spawns[0], r = random.nextIntB(total);
      for (const s of spawns) { r -= s.weight ?? 1; if (r < 0) { pick = s; break; } }
      const cnt = pick.count, count = typeof cnt === 'number' ? cnt : cnt.min_inclusive + random.nextIntB(cnt.max_inclusive - cnt.min_inclusive + 1);
      const type = String(pick.type).replace('minecraft:', ''), md = this.defs[type], width = md?.width ?? 0.9, height = md?.height ?? 1.3;
      let x = xo + random.nextIntB(16), z = zo + random.nextIntB(16), members = 0; const startX = x, startZ = z;
      for (let i = 0; i < count; i++) {
        let success = false;
        for (let attempts = 0; !success && attempts < 4; attempts++) {
          // getTopNonCollidingPos with the ON_GROUND placement
          let y = this.heightNoLeaves(x, z);
          if (info.flags[w.getState(x, y - 1, z)] & F.PATH_LAND) y--;
          const below = w.getState(x, y - 1, z);
          const ok = (info.sturdy[below] & 2) !== 0 && info.emission[below] < 14 && this.emptySpawnBlock(w.getState(x, y, z)) && this.emptySpawnBlock(w.getState(x, y + 1, z));
          if (ok) {
            const fx = Math.min(Math.max(x, xo + width), xo + 16 - width), fz = Math.min(Math.max(z, zo + width), zo + 16 - width), hw = width / 2;
            const box = [fx - hw, y, fz - hw, fx + hw, y + height, fz + hw];
            // Animal.checkAnimalSpawnRules: grass below (the light is fine on the surface of a fresh chunk)
            if (noCollision(w, g.blocks, info, box) && this.spawnable[w.getState(Math.floor(fx), y - 1, Math.floor(fz))]) {
              const yRot = random.nextFloat() * 360;
              // AgeableMob.finalizeSpawn: later members of a group are babies one time in twenty
              if (md) this.spawn(type, fx, y, fz, members > 0 && Math.random() <= 0.05, yRot);
              members++; success = true;
            }
          }
          x += random.nextIntB(5) - random.nextIntB(5);
          for (z += random.nextIntB(5) - random.nextIntB(5); x < xo || x >= xo + 16 || z < zo || z >= zo + 16; z = startZ + random.nextIntB(5) - random.nextIntB(5)) x = startX + random.nextIntB(5) - random.nextIntB(5);
        }
      }
    }
  }

  // ---------------- tick
  tick() {
    const g = this.game, p = g.player, sv = g.survival, pl = this.player;
    pl.x = p.x; pl.y = p.y; pl.z = p.z; pl.eyeY = p.y + p.eyeHeight; pl.yaw = p.yaw; pl.pitch = p.pitch; pl.alive = !sv.dead; pl.creative = sv.creative;
    pl.held = sv.inv.held?.id ?? null; pl.offhand = sv.inv.items[40]?.id ?? null;
    if (this.attackTicker < 100) this.attackTicker++;
    const range = g.simulationDistance * 16, pb = p.box();
    let removed = false;
    for (const m of this.list) {
      if (m.removed) { removed = true; continue; }
      if (Math.abs(m.x - p.x) > range || Math.abs(m.z - p.z) > range) continue;
      m.tick();
      // Entity.push between the player and a mob it touches
      if (m.alive && !sv.dead) {
        const b = m.box();
        if (pb[0] < b[3] && pb[3] > b[0] && pb[1] < b[4] && pb[4] > b[1] && pb[2] < b[5] && pb[5] > b[2]) {
          let xa = m.x - p.x, za = m.z - p.z, dd = Math.max(Math.abs(xa), Math.abs(za));
          if (dd >= 0.01) { dd = Math.sqrt(dd); xa /= dd; za /= dd; const pow = Math.min(1 / dd, 1); xa *= pow * 0.05; za *= pow * 0.05; m.vx += xa; m.vz += za; p.vx -= xa; p.vz -= za; }
        }
      }
    }
    if (removed) this.list = this.list.filter((m) => !m.removed);
  }

  // ---------------- the player's hand
  /** the mob the player looks at within reach (ProjectileUtil.getEntityHitResult): the nearest box the view ray enters */
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { mob: Mob; dist: number } | null {
    let best: Mob | null = null, bd = reach;
    for (const m of this.list) {
      if (!m.alive || Math.abs(m.x - ox) > reach + 2 || Math.abs(m.z - oz) > reach + 2) continue;
      const b = m.box(); let t0 = 0, t1 = bd, hit = true;
      const o = [ox, oy, oz], d = [dx, dy, dz];
      for (let a = 0; a < 3 && hit; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) hit = false; continue; }
        let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) hit = false;
      }
      if (hit && t0 < bd) { bd = t0; best = m; }
    }
    return best ? { mob: best, dist: bd } : null;
  }
  /** Player.attack: damage from the held item, scaled by how far the swing has recharged, with knockback and criticals */
  attack(m: Mob) {
    const g = this.game, p = g.player, sv = g.survival, held = sv.inv.held;
    // attack damage and speed with the modifiers of the held item
    let dmg = g.itemData.attribute(held?.id, 'attack_damage', 1);
    // getAttackStrengthScale(0.5): the swing recharges over 20 / attack speed ticks
    const scale = Math.min(Math.max((this.attackTicker + 0.5) / g.itemData.attackDelay(held?.id), 0), 1);
    dmg *= 0.2 + scale * scale * 0.8;
    this.attackTicker = 0;
    const full = scale > 0.9, sprintHit = p.sprinting && full;
    // a critical hit: falling, off the ground, not in water, with a recharged swing
    const crit = full && p.fallDistance > 0 && !p.onGround && !p.inWater && !p.sprinting && !p.flying;
    if (crit) dmg *= 1.5;
    if (!m.hurt('player', dmg, p.x, p.z)) { g.sounds.play('entity.player.attack.nodamage', 1, 1, [p.x, p.y, p.z]); return; }
    if (sprintHit) {
      // the extra knockback of a sprinting hit, away from where the player faces
      const yr = (p.yaw * Math.PI) / 180; m.knockback(0.5, Math.sin(yr), -Math.cos(yr));
      p.vx *= 0.6; p.vz *= 0.6; p.sprinting = false;
      g.sounds.play('entity.player.attack.knockback', 1, 1, [p.x, p.y, p.z]);
    } else if (crit) g.sounds.play('entity.player.attack.crit', 1, 1, [p.x, p.y, p.z]);
    else g.sounds.play(full ? 'entity.player.attack.strong' : 'entity.player.attack.weak', 1, 1, [p.x, p.y, p.z]);
    if (crit) for (let i = 0; i < 8; i++) this.world.particle('crit', m.x + (Math.random() - 0.5) * m.width, m.y + Math.random() * m.height, m.z + (Math.random() - 0.5) * m.width, (Math.random() - 0.5) * 0.6, Math.random() * 0.4, (Math.random() - 0.5) * 0.6);
    // weapons wear (ItemStack.hurtEnemy) and the attack costs a little food
    const weapon = held ? g.itemData.get(held.id, 'weapon') : null;
    if (weapon && !sv.creative) sv.damageHeld(weapon.item_damage_per_attack ?? 1);
    sv.exhaust(0.1);
  }
  /** right click on a mob; true when something happened */
  interact(m: Mob): boolean {
    const g = this.game, sv = g.survival, held = sv.inv.held;
    if (m.def.type === 'sheep' && held?.id === 'shears') {
      if (m.data.sheared || m.baby) return false;
      // Sheep.shear: one to three blocks of wool hop away
      g.sounds.play('entity.sheep.shear', 1, 1, [m.x, m.y, m.z]);
      for (const s of this.world.loot('shearing/sheep', m)) for (let i = 0; i < s.count; i++) sv.entities.spawn(m.x, m.y + 1, m.z, { id: s.id, count: 1 });
      m.data.sheared = true;
      if (!sv.creative) sv.damageHeld(1);
      return true;
    }
    if (m.def.type === 'cow' && held?.id === 'bucket' && !m.baby) {
      g.sounds.play('entity.cow.milk', 1, 1, [m.x, m.y, m.z]);
      if (!sv.creative) { sv.consumeHeld(); const milk: ItemStack = { id: 'milk_bucket', count: 1 }; if (!sv.inv.held) sv.inv.items[sv.inv.selected] = milk; else if (!sv.inv.add(milk)) sv.throwItem(milk); }
      return true;
    }
    if (m.interact(held?.id ?? null)) { if (!sv.creative) sv.consumeHeld(); return true; }
    return false;
  }

  save(): unknown[] { return this.list.filter((m) => m.alive).map((m) => m.save()); }
  load(list: unknown) {
    this.list = [];
    if (!Array.isArray(list)) return;
    for (const o of list as any[]) {
      const def = this.defs[o.t]; if (!def || !Array.isArray(o.p)) continue;
      const m = new Mob(this.world, def); m.setPos(o.p[0], o.p[1], o.p[2]); m.setRot(o.r ?? 0); m.health = o.h ?? def.maxHealth; m.age = o.a ?? 0; m.data = o.d ?? {};
      this.list.push(m);
    }
  }
}
