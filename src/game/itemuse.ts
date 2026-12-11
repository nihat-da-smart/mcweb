// Items used on blocks and in the air: the data driven block transformers of hoes, shovels and axes, bone meal, buckets.
import { SteerableMob } from './mobs/steerable';
import { boatKind } from './boats';
import { THROWABLE } from './projectiles';
import { FISH_BUCKETS, BUCKET_SOUNDS } from './mobs/aquatic';
import { Axolotl } from './mobs/axolotl';
import { SulfurCube } from './mobs/sulfurcube';
import type { Game, Hit } from '../engine/game';
import type { GSource } from './vibrations';
import type { Mob } from './mobs/entity';
import { campfireSmoke } from './blockentity';
import { F } from '../shared/stateinfo';
import type { ItemStack } from './items';
import { END } from './portal';

const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
const FACE = ['down', 'up', 'north', 'south', 'west', 'east'], DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];

export class ItemUse {
  constructor(private game: Game) {}
  private tagHas(tag: string, state: number): boolean {
    const g = this.game, name = g.blocks.name(state), list: string[] = g.worldgen.blockTags['minecraft:' + short(tag)] ?? [];
    return list.some((n) => short(n) === name);
  }
  /** BlockPredicate of the kinds the transformers use */
  private predicate(p: any, x: number, y: number, z: number): boolean {
    const g = this.game, o = p.offset ?? [0, 0, 0], s = g.world.getState(x + o[0], y + o[1], z + o[2]);
    switch (short(p.type)) {
      case 'all_of': return (p.predicates as any[]).every((q) => this.predicate(q, x, y, z));
      case 'any_of': return (p.predicates as any[]).some((q) => this.predicate(q, x, y, z));
      case 'not': return !this.predicate(p.predicate, x, y, z);
      case 'true': return true;
      case 'matching_blocks': { const b: string[] = Array.isArray(p.blocks) ? p.blocks : [p.blocks], name = g.blocks.name(s); return b.some((n) => (n.startsWith('#') ? this.tagHas(n.slice(1), s) : short(n) === name)); }
      case 'matching_block_tag': return this.tagHas(p.tag, s);
    }
    return false;
  }
  /** BlockStateProvider.getOptionalState for rule based providers: the first rule whose predicate holds */
  private provide(prov: any, x: number, y: number, z: number): number {
    const g = this.game, b = g.blocks, t = short(prov.type ?? 'simple');
    const state = (d: any): number => { let s = b.id(short(d.id ?? d.Name)); const props = d.properties ?? d.Properties; if (props) for (const k in props) if (b.hasProp(s, k)) s = b.with(s, k, String(props[k])); return s; };
    if (t === 'rule_based') { for (const r of prov.rules ?? []) if (this.predicate(r.if_true, x, y, z)) return this.provide(r.then, x, y, z); return prov.fallback ? this.provide(prov.fallback, x, y, z) : -1; }
    if (t === 'copy_properties') { const src = prov.source; return b.withPropertiesOf(src.type ? this.provide(src, x, y, z) : state(src), g.world.getState(x, y, z)); }
    if (prov.id || prov.Name) return state(prov);
    if (prov.state) return state(prov.state);
    return -1;
  }
  /** BlockTransformer.transformBlock: hoes till, shovels flatten, axes strip, scrape and take wax off */
  private transform(kind: string, h: Hit): boolean {
    const g = this.game, sv = g.survival, list = sv.gameData.transformers?.[short(kind)]; if (!list) return false;
    for (const t of list) {
      if ((t.disallowed_faces ?? []).includes(FACE[h.face])) continue;
      let ns = this.provide(t.block_state_provider, h.x, h.y, h.z); if (ns < 0) continue;
      const old = g.world.getState(h.x, h.y, h.z);
      if (t.update_from_neighbors !== false) { const u = g.sim.shapes.fromNeighbours(ns, h.x, h.y, h.z, g.sim, g.sim, g.sim.random); ns = u; }
      // ITEM_USED_ON_BLOCK while the block is still what it was (the axe on lit copper, wax taken off)
      g.advancements.usedOnLocation('item_used_on_block', h.x, h.y, h.z, sv.inv.held);
      if (t.loot) for (const s of sv.loot.table(t.loot, { state: old, x: h.x, y: h.y, z: h.z, tool: sv.inv.held, entity: true })) {
        if (t.drop_strategy === 'clicked_face') sv.entities.popResourceFromFace(h.x, h.y, h.z, h.face, s); else sv.entities.popResource(h.x, h.y, h.z, s);
      }
      const held = sv.inv.held!;
      if (sv.items.maxStack(held.id) > 1) { if (t.consume_on_use) sv.consumeHeld(); } else sv.damageHeld(t.item_damage_per_use ?? 0);
      g.sim.setBlock(h.x, h.y, h.z, ns, 11);
      if (t.sound) g.sounds.play(short(t.sound), 1, 1, [h.x + 0.5, h.y + 0.5, h.z + 0.5]);
      // BlockTransformer.TransformParticle.send: level event 3005 (scraped), 3003 (wax on) or 3004 (wax off) at the block
      const pe = t.particle === 'scrape' ? 3005 : t.particle === 'wax_on' ? 3003 : t.particle === 'wax_off' ? 3004 : 0;
      if (pe) g.sim.event(pe, h.x, h.y, h.z);
      g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player, ns);
      // (a double copper chest: the other half changes with it)
      if (t.transform_type === 'copper_chest' && g.info.isA(g.blocks.name(old), 'CopperChestBlock') && g.blocks.get(old, 'type') !== 'single') {
        const o = this.otherChestHalf(h.x, h.y, h.z, old);
        if (o) { g.vibes.atBlock('block_change', o[0], o[1], o[2], g.mobs.player, g.world.getState(o[0], o[1], o[2])); if (pe) g.sim.event(pe, o[0], o[1], o[2]); }
      }
      return true;
    }
    return false;
  }
  /**
   * HoneycombItem.useOn: copper of any age, and what is made of it, takes its waxed form (then it weathers no more); the wax
   * shines off it. A double copper chest takes the wax on both halves
   */
  private wax(h: Hit): boolean {
    const g = this.game, b = g.blocks, sv = g.survival, name = b.name(h.state), to = 'waxed_' + name;
    if (name.startsWith('waxed_') || !b.has(to)) return false;
    const ns = b.withPropertiesOf(b.id(to), h.state), at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5];
    // HoneycombItem.useOn: ITEM_USED_ON_BLOCK on the copper before it is waxed
    g.advancements.usedOnLocation('item_used_on_block', h.x, h.y, h.z, sv.inv.held);
    // (ItemStack.shrink: taken even from a creative player)
    const held = sv.inv.held!; if (--held.count <= 0) sv.inv.items[sv.inv.heldSlot] = null;
    g.sim.setBlock(h.x, h.y, h.z, ns, 11);
    g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player, ns);
    g.signs.waxParticles(h.x, h.y, h.z);
    g.sounds.play('item.honeycomb.wax_on', 1, 1, at);
    if (g.info.isA(name, 'ChestBlock') && b.get(h.state, 'type') !== 'single') {
      const o = this.otherChestHalf(h.x, h.y, h.z, h.state);
      if (o) { g.vibes.atBlock('block_change', o[0], o[1], o[2], g.mobs.player, g.world.getState(o[0], o[1], o[2])); g.signs.waxParticles(o[0], o[1], o[2]); g.sounds.play('item.honeycomb.wax_on', 1, 1, at); }
    }
    return true;
  }
  /** ChestBlock.getConnectedBlockPos: the other half of a double chest */
  private otherChestHalf(x: number, y: number, z: number, s: number): number[] | null {
    const b = this.game.blocks, type = b.get(s, 'type'), f = ['north', 'east', 'south', 'west'].indexOf(b.get(s, 'facing') ?? 'north');
    if (!type || type === 'single' || f < 0) return null;
    const d = [[0, -1], [1, 0], [0, 1], [-1, 0]][(f + (type === 'left' ? 1 : 3)) & 3];
    return [x + d[0], y, z + d[1]];
  }
  /** BoneMealItem.useOn: the bone meal in the hand on a block */
  private boneMeal(h: Hit): boolean {
    if (!this.growAt(h.x, h.y, h.z)) return false;
    const sv = this.game.survival, st = sv.inv.held!;
    sv.consumeHeld();
    // (ItemStack.causeUseVibration on what is left of the stack: none once the last one is used)
    if (st.count > 0) sv.useVibration(st, 'item_interact_finish');
    return true;
  }
  /** BoneMealItem.growCrop for the plants that can grow here so far (also what a dispenser does with bone meal) */
  growAt(hx: number, hy: number, hz: number): boolean {
    const h = { x: hx, y: hy, z: hz };
    const g = this.game, b = g.blocks, info = g.info, sim = g.sim, s = g.world.getState(h.x, h.y, h.z), name = b.name(s), r = sim.random;
    const is = (c: string) => info.isA(name, c), age = () => +b.get(s, 'age')!, maxAge = () => Math.max(...b.props[b.stateBlock[s]].find((p) => p[0] === 'age')![1].map(Number));
    let done = false;
    if (is('CropBlock') && b.hasProp(s, 'age')) {
      if (age() >= maxAge()) return false;
      // CropBlock.growCrops: two to five stages (beetroots a third of that)
      let inc = 2 + r.nextIntB(4); if (name === 'beetroots') inc = Math.trunc(inc / 3);
      sim.setBlock(h.x, h.y, h.z, b.with(s, 'age', String(Math.min(maxAge(), age() + inc))), 2); done = true;
    } else if (is('StemBlock')) {
      if (age() >= 7) return false;
      sim.setBlock(h.x, h.y, h.z, b.with(s, 'age', String(Math.min(7, age() + 2 + r.nextIntB(4)))), 2); done = true;
    } else if (is('SweetBerryBushBlock') || is('CocoaBlock')) {
      if (age() >= maxAge()) return false;
      sim.setBlock(h.x, h.y, h.z, b.with(s, 'age', String(Math.min(maxAge(), age() + 1))), 2); done = true;
    } else if (is('MangrovePropaguleBlock') && b.get(s, 'hanging') === 'true') {
      // a hanging propagule ripens by one stage
      if (b.get(s, 'age') === '4') return false;
      sim.setBlock(h.x, h.y, h.z, sim.cycle(s, 'age'), 2); done = true;
    } else if (is('SaplingBlock')) {
      // SaplingBlock: valid when the tree could grow here at all; it advances 45 % of the time
      const trees = g.trees;
      if (!trees.canGrow(h.x, h.y, h.z, s) || !trees.minHeightOk(h.y, s)) return false;
      if (Math.random() < 0.45) trees.advance(h.x, h.y, h.z, s);
      done = true;
    } else if (name === 'azalea' || name === 'flowering_azalea') {
      // AzaleaBlock: grows straight into the tree
      if (!g.trees.minHeightOk(h.y, s, 2) || (info.fluid[g.world.getState(h.x, h.y + 1, h.z)] & 3) !== 0) return false;
      if (Math.random() < 0.45) g.trees.grow(h.x, h.y, h.z, s);
      done = true;
    } else if (name === 'short_grass' || name === 'fern') {
      // TallGrassBlock.performBonemeal: grows into the double plant when there is room
      const tall = name === 'fern' ? 'large_fern' : 'tall_grass';
      if (!(info.flags[g.world.getState(h.x, h.y + 1, h.z)] & F.AIR)) return false;
      sim.setBlock(h.x, h.y, h.z, b.id(tall, { half: 'lower' }), 2); sim.setBlock(h.x, h.y + 1, h.z, b.id(tall, { half: 'upper' }), 2); done = true;
    } else if (is('TallFlowerBlock')) {
      const item = info.blockData.get(name)?.item; if (!item) return false;
      g.survival.entities.popResource(h.x, h.y, h.z, { id: item, count: 1 }); done = true;
    } else if (is('CaveVinesBlock') || is('CaveVinesPlantBlock')) {
      if (b.get(s, 'berries') === 'true') return false;
      sim.setBlock(h.x, h.y, h.z, b.with(s, 'berries', 'true'), 2); done = true;
    }
    if (!done) return false;
    // level event 1505: the sound and the green specks of growth
    g.sounds.play('item.bone_meal.use', 1, 1, [h.x + 0.5, h.y + 0.5, h.z + 0.5]);
    this.growthParticles(h.x, h.y, h.z, 15);
    return true;
  }
  /** ParticleUtils.spawnParticleInBlock with happy villager specks: within the block, up to the top of its shape */
  growthParticles(x: number, y: number, z: number, count: number) {
    const g = this.game, s = g.world.getState(x, y, z), info = g.info, gs = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    let top = 1;
    if (!(info.flags[s] & F.AIR)) { top = 0; const sh = info.shapes[info.outline[s]] ?? []; for (let k = 0; k < sh.length; k += 6) top = Math.max(top, sh[k + 4]); }
    for (let i = 0; i < count; i++) {
      const vx = gs() * 0.02, vy = gs() * 0.02, vz = gs() * 0.02;
      g.effects.spawn('happy_villager', x + Math.random(), y + Math.random() * top, z + Math.random(), vx, vy, vz);
    }
  }
  /** BucketPickup.pickupBlock at a position: a source block, or the water inside a waterlogged block. Returns the filled bucket or null */
  scoopAt(x: number, y: number, z: number, at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5]): string | null {
    const g = this.game, info = g.info, b = g.blocks, sim = g.sim, s = g.world.getState(x, y, z), fl = info.fluid[s];
    if (b.name(s) === 'powder_snow') {
      // PowderSnowBlock.pickupBlock: the snow comes up whole, with the dust of a broken block
      sim.setBlock(x, y, z, 0, 11); sim.event(2001, x, y, z, s);
      g.sounds.play('item.bucket.fill_powder_snow', 1, 1, at);
      g.vibes.post('fluid_pickup', x + 0.5, y + 0.5, z + 0.5, (g.sim.actor ?? null) as GSource | null);
      return 'powder_snow_bucket';
    }
    if ((fl & 4) === 0) return null;
    const lava = (fl & 3) === 2;
    if (info.flags[s] & F.LIQUID) sim.setBlock(x, y, z, 0, 11);
    else if (b.get(s, 'waterlogged') === 'true') { sim.setBlock(x, y, z, b.with(s, 'waterlogged', 'false'), 3); if (!sim.rules.canSurvive(g.world.getState(x, y, z), x, y, z, sim)) sim.destroyBlock(x, y, z, true); }
    else return null;
    g.sounds.play(lava ? 'item.bucket.fill_lava' : 'item.bucket.fill', 1, 1, at);
    // BucketItem.use: GameEvent.FLUID_PICKUP by whoever took it
    g.vibes.post('fluid_pickup', x + 0.5, y + 0.5, z + 0.5, (g.sim.actor ?? null) as GSource | null);
    return lava ? 'lava_bucket' : 'water_bucket';
  }
  /** BucketItem.emptyContents where water evaporates (the Nether): a hiss and a puff of smoke instead of water */
  private evaporate(x: number, y: number, z: number): boolean {
    const g = this.game; if (!g.sim.waterEvaporates) return false;
    g.sounds.play('block.fire.extinguish', 0.5, 2.6 + (Math.random() - Math.random()) * 0.8, [x + 0.5, y + 0.5, z + 0.5]);
    for (let i = 0; i < 8; i++) g.effects.spawn('large_smoke', x + Math.random(), y + Math.random(), z + Math.random());
    return true;
  }
  /** BucketItem.emptyContents without a player (a dispenser): the fluid goes into the block at the position if it can */
  pourAt(fluid: number, x: number, y: number, z: number): boolean {
    const g = this.game, info = g.info, b = g.blocks, sim = g.sim, s = g.world.getState(x, y, z);
    const air = (info.flags[s] & F.AIR) !== 0, replace = (info.flags[s] & F.REPLACEABLE) !== 0 || !(info.flags[s] & F.SOLID);
    const container = fluid === 1 && b.hasProp(s, 'waterlogged') && b.get(s, 'waterlogged') === 'false' && !(info.isA(b.name(s), 'SlabBlock') && b.get(s, 'type') === 'double');
    if (!(air || replace || container)) return false;
    if (fluid === 1 && this.evaporate(x, y, z)) return true;
    if (container) this.waterlog(x, y, z, s);
    else {
      if (replace && !air && !(info.flags[s] & F.LIQUID)) sim.destroyBlock(x, y, z, true);
      if (!sim.setBlock(x, y, z, b.id(fluid === 1 ? 'water' : 'lava'), 11) && (info.fluid[g.world.getState(x, y, z)] & 4) === 0) return false;
    }
    g.sounds.play(fluid === 1 ? 'item.bucket.empty' : 'item.bucket.empty_lava', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    g.vibes.post('fluid_place', x + 0.5, y + 0.5, z + 0.5, null);
    return true;
  }
  /**
   * SimpleWaterloggedBlock.placeLiquid: water into a block that holds it. CampfireBlock.placeLiquid: a lit campfire goes out
   * with a hiss and a cloud of smoke (CampfireBlock.douse, GameEvent.BLOCK_CHANGE)
   */
  waterlog(x: number, y: number, z: number, s: number) {
    const g = this.game, b = g.blocks, sim = g.sim;
    let ns = b.with(s, 'waterlogged', 'true');
    if (g.info.isA(b.name(s), 'CampfireBlock') && b.get(s, 'lit') === 'true') {
      g.sounds.play('entity.generic.extinguish_fire', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
      for (let i = 0; i < 20; i++) campfireSmoke(g.effects, x, y, z, b.get(s, 'signal_fire') === 'true', true);
      g.vibes.atBlock('block_change', x, y, z);
      ns = b.with(ns, 'lit', 'false');
    }
    sim.setBlock(x, y, z, ns, 3); sim.fluidTick(x, y, z, 5);
    // DriedGhastBlock.placeLiquid: with a sound of its own
    if (b.name(s) === 'dried_ghast') g.sounds.play('block.dried_ghast.place_in_water', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
  }
  /**
   * EndPortalFrameBlock.getOrCreatePortalShape().find: BlockPattern.find of the ring of twelve frames with eyes, facing in,
   * tried from each position of the 5 x 5 x 5 box above the frame (x first, then y, then z) in every orientation. Returns the
   * pattern's front top left corner, or null.
   */
  private endPortalShape(x: number, y: number, z: number): [number, number, number] | null {
    const g = this.game, b = g.blocks, w = g.world;
    const ROWS = ['?vvv?', '>???<', '>???<', '>???<', '?^^^?'], FACE: Record<string, string> = { '^': 'south', '>': 'west', v: 'north', '<': 'east' };
    const STEP = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
    const test = (ch: string, s: number) => ch === '?' || (b.name(s) === 'end_portal_frame' && b.get(s, 'eye') === 'true' && b.get(s, 'facing') === FACE[ch]);
    for (let tz = z; tz < z + 5; tz++) for (let ty = y; ty < y + 5; ty++) for (let tx = x; tx < x + 5; tx++) {
      for (let fd = 0; fd < 6; fd++) for (let ud = 0; ud < 6; ud++) {
        if (ud === fd || ud === (fd ^ 1)) continue;
        const F = STEP[fd], U = STEP[ud], R = [F[1] * U[2] - F[2] * U[1], F[2] * U[0] - F[0] * U[2], F[0] * U[1] - F[1] * U[0]];
        let ok = true;
        for (let c = 0; c < 5 && ok; c++) for (let r = 0; r < 5; r++) {
          const ch = ROWS[r][c]; if (ch === '?') continue;
          if (!test(ch, w.getState(tx - U[0] * r + R[0] * c, ty - U[1] * r + R[1] * c, tz - U[2] * r + R[2] * c))) { ok = false; break; }
        }
        if (ok) return [tx, ty, tz];
      }
    }
    return null;
  }
  /** Item.useOn for items that are not blocks: 1 when the item did something, 2 when it failed (and nothing else may be tried) */
  useOn(h: Hit): number {
    const g = this.game, held = g.survival.inv.held; if (!held) return 0;
    const tr = g.itemData.get(held.id, 'block_transformer');
    if (tr && this.transform(String(tr), h)) return 1;
    if (held.id === 'honeycomb' && this.wax(h)) return 1;
    // ArmorStandItem.useOn: a stand where a block would go, facing the player in eighths of a turn
    if (held.id === 'armor_stand') return this.placeArmorStand(h, held);
    // MapItem.useOn a banner: its mark goes on the map, or comes off
    if (held.map !== undefined && g.info.isA(g.blocks.name(h.state), 'AbstractBannerBlock')) return g.maps.toggleBanner(held, h.x, h.y, h.z) ? 1 : 2;
    // ShearsItem.useOn: the tip of a growing plant (kelp, vines) is cut back so it grows no further
    if (held.id === 'shears' && g.info.isA(g.blocks.name(h.state), 'GrowingPlantHeadBlock') && g.blocks.get(h.state, 'age') !== '25') {
      g.sounds.play('block.growing_plant.crop', 1, 1, [h.x + 0.5, h.y + 0.5, h.z + 0.5]);
      const ns = g.blocks.with(h.state, 'age', '25'); g.sim.setBlock(h.x, h.y, h.z, ns, 3);
      g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player, ns);
      g.survival.damageHeld(1); return 1;
    }
    if (held.id === 'bone_meal' && this.boneMeal(h)) return 1;
    // CompassItem.useOn a lodestone: the compass follows it (one of a stack becomes a lodestone compass of its own)
    if (held.id === 'compass' && g.blocks.name(h.state) === 'lodestone') {
      g.sounds.play('item.lodestone_compass.lock', 1, 1, [h.x + 0.5, h.y + 0.5, h.z + 0.5]);
      const tracker = { dim: g.dim, pos: [h.x, h.y, h.z] as [number, number, number], tracked: true }, sv = g.survival;
      if (!sv.creative && held.count === 1) held.lodestone = tracker;
      else {
        const c = sv.items.copy(held, 1); c.lodestone = tracker;
        if (!sv.creative) sv.consumeHeld();
        sv.inv.add(c); if (c.count > 0) sv.throwItem(c, false);
      }
      return 1;
    }
    if (held.id === 'flint_and_steel' || held.id === 'fire_charge') return this.ignite(h, held.id);
    // HangingEntityItem.useOn: a painting on the side of a block
    if (held.id === 'painting') return g.paintings.place(h, held);
    // CushionItem.useOn: a cushion on top of a block
    // (2: InteractionResult.FAIL, nothing else is tried)
    if (held.id.endsWith('_cushion') && g.cushions.colorOf(held.id)) { const r = g.cushions.place(h, held); return r < 0 ? 2 : r; }
    // ItemFrameItem.useOn: a frame on the face that was clicked
    if (held.id === 'item_frame' || held.id === 'glow_item_frame') return g.itemFrames.place(h, held.id === 'glow_item_frame');
    // EndCrystalItem.useOn: on obsidian or bedrock with air above and nothing in the two blocks over it, a crystal without its
    // base; in the End it may be the last of the four that bring the dragon back
    if (held.id === 'end_crystal') {
      const n = g.blocks.name(g.world.getState(h.x, h.y, h.z)), x = h.x, y = h.y + 1, z = h.z;
      if ((n !== 'obsidian' && n !== 'bedrock') || !(g.info.flags[g.world.getState(x, y, z)] & F.AIR)) return 0;
      const q = [x, y, z, x + 1, y + 2, z + 1], meets = (b: number[]) => q[0] < b[3] && q[3] > b[0] && q[1] < b[4] && q[4] > b[1] && q[2] < b[5] && q[5] > b[2];
      if ((!g.survival.dead && !g.survival.spectator && meets(g.player.box())) || g.mobs.list.some((m) => !m.removed && meets(m.box())) ||
        g.endFight.list.some((c) => !c.dead && meets(g.endFight.box(c))) || g.survival.entities.items.some((e) => !e.dead && meets([e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125]))) return 0;
      g.endFight.add(x + 0.5, y, z + 0.5, false);
      g.vibes.atBlock('entity_place', x, y, z, g.mobs.player);
      if (g.dim === END) g.endFight.tryRespawn();
      g.survival.consumeHeld();
      return 1;
    }
    // EnderEyeItem.useOn: an eye goes into an empty end portal frame; a full ring of them opens the portal
    if (held.id === 'ender_eye') {
      const st = g.world.getState(h.x, h.y, h.z);
      if (g.blocks.name(st) !== 'end_portal_frame' || g.blocks.get(st, 'eye') === 'true') return 0;
      g.sim.setBlock(h.x, h.y, h.z, g.blocks.with(st, 'eye', 'true'), 2);
      g.sim.updateNeighbourForOutputSignal(h.x, h.y, h.z, g.blocks.stateBlock[st]);
      g.survival.consumeHeld();
      // level event 1503: the sound and a puff of smoke over the eye
      g.sounds.play('block.end_portal_frame.fill', 1, 1, [h.x + 0.5, h.y + 0.5, h.z + 0.5]);
      for (let i = 0; i < 16; i++) g.effects.spawn('smoke', h.x + (5 + Math.random() * 6) / 16, h.y + 0.8125, h.z + (5 + Math.random() * 6) / 16);
      const m = this.endPortalShape(h.x, h.y, h.z);
      if (m) {
        const px = m[0] - 3, py = m[1], pz = m[2] - 3;
        for (let dx = 0; dx < 3; dx++) for (let dz = 0; dz < 3; dz++) { g.sim.destroyBlock(px + dx, py, pz + dz, true); g.sim.setBlock(px + dx, py, pz + dz, g.blocks.id('end_portal'), 2); }
        // global level event 1038: heard from wherever the player is, two blocks off in the portal's direction
        const p = g.player, ex = px + 1.5 - p.x, ey = py + 0.5 - (p.y + p.eyeHeight), ez = pz + 1.5 - p.z, l = Math.hypot(ex, ey, ez) || 1;
        // (ServerLevel.globalLevelEvent: without the game rule global_sound_events it is a plain level event, which plays nothing)
        if (g.rules.globalSoundEvents) g.sounds.play('block.end_portal.spawn', 1, 1, [p.x + (ex / l) * 2, p.y + p.eyeHeight + (ey / l) * 2, p.z + (ez / l) * 2]);
      }
      return 1;
    }
    // PotionItem.useOn: water poured on dirt (from above or a side) turns it to mud
    if (held.id === 'potion' && held.potion === 'water' && h.face !== 0 && (g.worldgen.blockTags['minecraft:convertible_to_mud'] ?? []).includes('minecraft:' + g.blocks.name(h.state))) {
      const at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5];
      g.sounds.play('entity.generic.splash', 1, 1, at);
      this.fillResult({ id: 'glass_bottle', count: 1 });
      // ServerLevel.sendParticles with a speed of 1: each drop gets a random push (which a splash ignores when it goes up)
      const gs = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
      for (let i = 0; i < 5; i++) g.effects.spawn('splash', h.x + Math.random(), h.y + 1, h.z + Math.random(), gs(), gs(), gs());
      g.sounds.play('item.bottle.empty', 1, 1, at);
      g.sim.setBlock(h.x, h.y, h.z, g.blocks.id('mud'), 3);
      return 1;
    }
    // FireworkRocketItem.useOn: the rocket goes up from where the block was clicked, 0.15 out from the face
    // (not while gliding: then it is used in the air)
    if (held.id === 'firework_rocket' && !g.player.fallFlying) {
      g.projectiles.launchRocket(held, h.px + DX[h.face] * 0.15, h.py + DY[h.face] * 0.15, h.pz + DZ[h.face] * 0.15);
      g.survival.consumeHeld();
      return 1;
    }
    // SpawnEggItem.useOn: into the block that was clicked when nothing can stand in the way there, else next to its face
    const egg = this.eggType(held);
    // (SpawnEggItem.useOn: not a kind that may not be on Peaceful)
    if (egg && !g.mobs.canSpawnType(egg)) return 0;
    // SpawnEggItem.useOn: a spawner takes the egg's mob (when the game rule lets spawners work)
    const eggOn = g.blocks.name(g.world.getState(h.x, h.y, h.z));
    if (egg && (eggOn === 'spawner' || eggOn === 'trial_spawner')) {
      if (!g.rules.spawnerBlocksWork) { g.chatHud.add(g.uiAssets.tr('advMode.notEnabled.spawner')); return 0; }
      const be = g.survival.blockEntities.ensure(h.x, h.y, h.z); if (!be) return 0;
      // (TrialSpawnerBlockEntity.setEntityId: both of its trials send that kind from now on)
      if (eggOn === 'trial_spawner') g.trials.setEntityId(be, egg); else g.spawners.setEntityId(be, egg);
      g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player);
      g.survival.consumeHeld();
      return 1;
    }
    if (egg) {
      const g2 = this.game, into = g2.info.collision[g2.world.getState(h.x, h.y, h.z)] === 0;
      const x = into ? h.x : h.x + DX[h.face], y = into ? h.y : h.y + DY[h.face], z = into ? h.z : h.z + DZ[h.face];
      if (!g2.mobs.spawnFromEgg(egg, x, y, z, true, !into && h.face === 1)) return 0;
      g2.survival.consumeHeld();
      // (SpawnEggItem.spawnMob: GameEvent.ENTITY_PLACE by the player where it appeared)
      g2.vibes.atBlock('entity_place', x, y, z, g2.mobs.player);
      return 1;
    }
    return 0;
  }
  /**
   * FlintAndSteelItem.useOn and FireChargeItem.useOn: an unlit campfire or candle is lit; else fire starts against the
   * clicked face, where fire can be. The steel wears, the charge is used up.
   */
  private ignite(h: Hit, id: string): number {
    const g = this.game, sv = g.survival, b = g.blocks, sim = g.sim, steel = id === 'flint_and_steel', name = b.name(h.state);
    if (sv.mode === 'adventure') return 0;
    const sound = (x: number, y: number, z: number) => {
      if (steel) g.sounds.play('item.flintandsteel.use', 1, Math.random() * 0.4 + 0.8, [x + 0.5, y + 0.5, z + 0.5]);
      else g.sounds.play('item.firecharge.use', 1, (Math.random() - Math.random()) * 0.2 + 1, [x + 0.5, y + 0.5, z + 0.5]);
    };
    const used = () => { if (steel) sv.damageHeld(1); else sv.consumeHeld(); return 1; };
    // CampfireBlock.canLight, CandleBlock.canLight and CandleCakeBlock.canLight
    if ((g.info.isA(name, 'CampfireBlock') || g.info.isA(name, 'AbstractCandleBlock')) && b.get(h.state, 'lit') === 'false' && b.get(h.state, 'waterlogged') !== 'true') {
      sound(h.x, h.y, h.z); sim.setBlock(h.x, h.y, h.z, b.with(h.state, 'lit', 'true'), 11);
      g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player);
      return used();
    }
    const x = h.x + DX[h.face], y = h.y + DY[h.face], z = h.z + DZ[h.face];
    // UseOnContext.getHorizontalDirection: a portal frame next to the spot is filled across the way the player faces
    const facing = [3, 4, 2, 5][Math.floor(g.player.yaw / 90 + 0.5) & 3];
    if (!sim.fire.canBePlacedAt(x, y, z, facing)) return 0;
    sound(x, y, z); sim.fire.place(x, y, z, steel ? 11 : 3);
    g.vibes.atBlock('block_place', x, y, z, g.mobs.player);
    return used();
  }
  /** SpawnEggItem.getType: the mob a spawn egg holds (the id of its entity_data component) */
  eggType(held: ItemStack): string | null {
    const e = this.game.itemData.get(held.id, 'entity_data');
    return e && typeof e.id === 'string' && held.id.endsWith('_spawn_egg') ? short(e.id) : null;
  }
  /** ItemUtils.createFilledResult: the used bucket becomes the other kind (creative keeps what it holds) */
  private swapBucket(result: string) { this.fillResult({ id: result, count: 1 }); }
  /**
   * ItemUtils.createFilledResult: the held item turns into another (a bucket or a bottle filled or emptied). A creative player
   * keeps the held one and gets the new one only if they have none yet (unless `limitCreative` is off).
   */
  fillResult(result: ItemStack, limitCreative = true) {
    const sv = this.game.survival, inv = sv.inv, held = inv.held!;
    if (limitCreative && sv.creative) { if (!inv.items.some((s) => sv.items.same(s, result))) inv.add({ ...result }); return; }
    // (ItemStack.consume: nothing is used up in creative)
    if (!sv.creative && --held.count <= 0) { inv.items[inv.heldSlot] = { ...result }; return; }
    const r: ItemStack = { ...result }; inv.add(r); if (r.count > 0) sv.throwItem(r);
  }
  /**
   * CauldronInteractions (AbstractCauldronBlock.useItemOn): buckets fill or empty a cauldron, bottles take water out or put
   * it in, water washes the dye out of leather. 0: nothing for this item (the empty hand is tried), 1: done, 2: refused but
   * taken (lava or powder snow under water)
   */
  cauldron(h: Hit): number {
    const g = this.game, sv = g.survival, b = g.blocks, sim = g.sim, held = sv.inv.held; if (!held) return 0;
    const x = h.x, y = h.y, z = h.z, s = g.world.getState(x, y, z), name = b.name(s), lvl = +(b.get(s, 'level') ?? 0), at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
    if (!['cauldron', 'water_cauldron', 'lava_cauldron', 'powder_snow_cauldron'].includes(name)) return 0;
    const underWater = () => (g.info.fluid[g.world.getState(x, y + 1, z)] & 3) === 1;
    const set = (id: string, level?: number) => sim.setBlock(x, y, z, level === undefined ? b.id(id) : b.with(b.id(id), 'level', String(level)), 3);
    // (GameEvent.FLUID_PICKUP or FLUID_PLACE at the cauldron, from no one)
    const ev = (e: 'fluid_pickup' | 'fluid_place') => g.vibes.atBlock(e, x, y, z);
    // the statistics of the interactions: fill_cauldron for what is poured in, use_cauldron for what is taken out or added
    // a bottle at a time, and the item counts as used
    const st = sv.stats, used = (stat: string) => { st.custom(stat); st.award('used', held.id); };
    // the buckets, the same for every kind of cauldron
    if (held.id === 'water_bucket') { used('fill_cauldron'); this.fillResult({ id: 'bucket', count: 1 }); set('water_cauldron', 3); g.sounds.play('item.bucket.empty', 1, 1, at); ev('fluid_place'); return 1; }
    if (held.id === 'lava_bucket') { if (underWater()) return 2; used('fill_cauldron'); this.fillResult({ id: 'bucket', count: 1 }); set('lava_cauldron'); g.sounds.play('item.bucket.empty_lava', 1, 1, at); ev('fluid_place'); return 1; }
    if (held.id === 'powder_snow_bucket') { if (underWater()) return 2; used('fill_cauldron'); this.fillResult({ id: 'bucket', count: 1 }); set('powder_snow_cauldron', 3); g.sounds.play('item.bucket.empty_powder_snow', 1, 1, at); ev('fluid_place'); return 1; }
    const water = held.id === 'potion' && held.potion === 'water';
    /** LayeredCauldronBlock.lowerFillLevel (GameEvent.BLOCK_CHANGE) */
    const lower = () => { if (lvl - 1 <= 0) set('cauldron'); else set(name, lvl - 1); g.vibes.atBlock('block_change', x, y, z, null, g.world.getState(x, y, z)); };
    if (name === 'cauldron') {
      if (water) { used('use_cauldron'); this.fillResult({ id: 'glass_bottle', count: 1 }); set('water_cauldron', 1); g.sounds.play('item.bottle.empty', 1, 1, at); ev('fluid_place'); return 1; }
      return 0;
    }
    if (name === 'water_cauldron') {
      if (held.id === 'bucket') { if (lvl !== 3) return 0; used('use_cauldron'); this.fillResult({ id: 'water_bucket', count: 1 }); set('cauldron'); g.sounds.play('item.bucket.fill', 1, 1, at); ev('fluid_pickup'); return 1; }
      if (held.id === 'glass_bottle') { used('use_cauldron'); this.fillResult({ id: 'potion', count: 1, potion: 'water' }); lower(); g.sounds.play('item.bottle.fill', 1, 1, at); ev('fluid_pickup'); return 1; }
      if (water) { if (lvl === 3) return 0; used('use_cauldron'); this.fillResult({ id: 'glass_bottle', count: 1 }); set(name, lvl + 1); g.sounds.play('item.bottle.empty', 1, 1, at); ev('fluid_place'); return 1; }
      // dyedItemIteration: the colour washes out of leather, a level of water with it
      if (sv.items.inTag(held.id, 'cauldron_can_remove_dye')) { if (held.color === undefined) return 0; delete held.color; st.custom('clean_armor'); lower(); return 1; }
      // bannerInteraction: the last pattern of a banner washes off (into a banner of its own)
      if (sv.items.inTag(held.id, 'banners')) {
        if (!held.patterns?.length) return 0;
        const cleaned = sv.items.copy(held, 1); cleaned.patterns = held.patterns.slice(0, -1); if (!cleaned.patterns.length) delete cleaned.patterns;
        this.fillResult(cleaned, false); st.custom('clean_banner'); lower(); return 1;
      }
      // shulkerBoxInteraction: a dyed shulker box comes out a plain one, with what it holds
      if (held.id.endsWith('_shulker_box') && g.info.isA(g.assets.items?.[held.id]?.block ?? '', 'ShulkerBoxBlock')) {
        const cleaned: ItemStack = { ...sv.items.copy(held, 1), id: 'shulker_box' };
        this.fillResult(cleaned, false); st.custom('clean_shulker_box'); lower(); return 1;
      }
      return 0;
    }
    if (name === 'lava_cauldron' && held.id === 'bucket') { used('use_cauldron'); this.fillResult({ id: 'lava_bucket', count: 1 }); set('cauldron'); g.sounds.play('item.bucket.fill_lava', 1, 1, at); ev('fluid_pickup'); return 1; }
    if (name === 'powder_snow_cauldron' && held.id === 'bucket') { if (lvl !== 3) return 0; used('use_cauldron'); this.fillResult({ id: 'powder_snow_bucket', count: 1 }); set('cauldron'); g.sounds.play('item.bucket.fill_powder_snow', 1, 1, at); ev('fluid_pickup'); return 1; }
    return 0;
  }
  /** MobBucketItem.spawn: the fish of a bucket keeps its health and look, never despawns, and says hello */
  releaseFish(stack: ItemStack, x: number, y: number, z: number, by: GSource | null = null) {
    const type = FISH_BUCKETS[stack.id]; if (!type) return;
    const m = this.game.mobs.spawn(type, x + 0.5, y, z + 0.5, false, undefined, undefined, 'bucket'); if (!m) return;
    // (MobBucketItem.checkExtraContent: GameEvent.ENTITY_PLACE)
    this.game.vibes.atBlock('entity_place', x, y, z, by);
    const d = stack.mob ?? {};
    if (typeof d.health === 'number') m.health = Math.min(d.health, m.maxHealth);
    for (const k of ['variant', 'pattern', 'base', 'patternColor']) if (d[k] !== undefined) m.data[k] = d[k];
    // Axolotl.loadFromBucketTag: its age, whether it is held young, what is left of its rest from hunting
    if (m instanceof Axolotl) { if (typeof d.age === 'number') m.age = d.age; if (typeof d.hunt === 'number' && d.hunt > 0) m.data.huntUntil = this.game.mobs.world.gameTime() + d.hunt; }
    // Tadpole.loadFromBucketTag: its age, and whether it is held young
    else if (typeof d.age === 'number') m.data.tadAge = d.age;
    if (d.ageLocked) m.data.ageLocked = true;
    m.data.persistent = true; m.data.fromBucket = true;
    m.playSound(m.soundOf('ambient'));
  }
  /**
   * MobBucketItem.spawn for a sulfur cube bucket: the cube (a grown one) with its health, name, block and age back, from a
   * bucket and so never despawning; GameEvent.ENTITY_PLACE
   */
  releaseCube(stack: ItemStack, x: number, y: number, z: number, by: GSource | null = null) {
    const m = this.game.mobs.spawn('sulfur_cube', x + 0.5, y, z + 0.5, false, undefined, undefined, 'bucket');
    if (!(m instanceof SulfurCube)) return;
    m.loadBucket(stack.mob ?? {});
    this.game.vibes.atBlock('entity_place', x, y, z, by);
  }
  /** BucketItem.use: scoop up a source block, or pour the bucket out. 1 when something happened. */
  /** ArmorStandItem.useOn: not under a block; where its box is free of blocks and of everything else */
  private placeArmorStand(h: Hit, held: ItemStack): number {
    const g = this.game, sv = g.survival, w = g.world;
    if (h.face === 0 || !sv.mayBuild) return 2;
    // BlockPlaceContext.getClickedPos: the block clicked when it may be replaced, else the one beside it
    const rep = (g.info.flags[h.state] & F.REPLACEABLE) !== 0, x = rep ? h.x : h.x + DX[h.face], y = rep ? h.y : h.y + DY[h.face], z = rep ? h.z : h.z + DZ[h.face];
    const box = [x + 0.25, y, z + 0.25, x + 0.75, y + 1.975, z + 0.75];
    const hits = (b: ArrayLike<number>) => box[0] < b[3] && box[3] > b[0] && box[1] < b[4] && box[4] > b[1] && box[2] < b[5] && box[5] > b[2];
    for (let bx = Math.floor(box[0]); bx <= Math.floor(box[3]); bx++) for (let by = Math.floor(box[1]); by <= Math.floor(box[4]); by++) for (let bz = Math.floor(box[2]); bz <= Math.floor(box[5]); bz++) {
      const sh = g.info.shapes[g.info.collision[w.getState(bx, by, bz)]];
      for (let i = 0; i < sh.length; i += 6) if (hits([bx + sh[i], by + sh[i + 1], bz + sh[i + 2], bx + sh[i + 3], by + sh[i + 4], bz + sh[i + 5]])) return 2;
    }
    if ((!sv.spectator && hits(g.player.box())) || g.mobs.list.some((m) => !m.removed && hits(m.box())) || g.survival.entities.items.some((e) => !e.dead && hits([e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125]))) return 2;
    if (g.boats.boats.list.some((b) => !b.dead && hits(g.boats.boats.box(b))) || g.carts.carts.list.some((c) => !c.dead && hits(g.carts.carts.box(c)))) return 2;
    const yaw = g.player.yaw - 180, wrapped = ((yaw % 360) + 540) % 360 - 180, yRot = Math.floor((wrapped + 22.5) / 45) * 45;
    const m = g.mobs.spawn('armor_stand', x + 0.5, y, z + 0.5, false, yRot); if (!m) return 2;
    m.yRot = m.yRotO = m.yBodyRot = m.yBodyRotO = m.yHeadRot = m.yHeadRotO = yRot;
    if (held.name !== undefined) m.data.customName = held.name;
    m.data.persistent = true;
    g.sounds.play('entity.armor_stand.place', 0.75, 0.8, [m.x, m.y, m.z]);
    g.vibes.post('entity_place', m.x, m.y, m.z, g.mobs.player);
    sv.consumeHeld();
    return 1;
  }
  use(): number {
    const g = this.game, sv = g.survival, held = sv.inv.held; if (!held) return 0;
    // BoatItem.use: a boat on the block or the water looked at
    if (boatKind(held.id)) return g.boats.place(held);
    // FishingRodItem.use: the line goes out, or comes in
    if (held.id === 'fishing_rod') return g.fishing.use();
    // EmptyMapItem.use: a map of where the player stands
    if (held.id === 'map') return g.maps.useEmpty();
    // WritableBookItem and WrittenBookItem.use: the book opens (Player.openItemGui)
    if (held.id === 'writable_book' || held.id === 'written_book') return g.books.open(held, sv.inv.hand);
    // FoodOnAStickItem.use: on the saddled pig (or strider) it steers, the stick gives a boost and wears down (into a fishing rod)
    const steers = held.id === 'carrot_on_a_stick' ? 'pig' : held.id === 'warped_fungus_on_a_stick' ? 'strider' : null;
    if (steers) {
      const v = g.player.vehicle;
      if (!(v instanceof SteerableMob) || v.def.type !== steers || !v.controlled || !v.boost()) return 0;
      sv.damageHeld(steers === 'pig' ? 7 : 1, 'fishing_rod');
      return 1;
    }
    // FireworkRocketItem.use: gliding, the rocket goes off on the player and drives them along the look
    if (held.id === 'firework_rocket' && g.player.fallFlying) { g.projectiles.boostRocket(held); sv.consumeHeld(); return 1; }
    // BottleItem.use: a glass bottle aimed at water (a source, or a block that holds water) fills
    if (held.id === 'glass_bottle') {
      // first the dragon's breath: a cloud of the dragon's within two blocks of the player gives up half a block of radius
      const p = g.player, pb = p.box();
      const cloud = g.projectiles.clouds.find((c) => !c.dead && (c.owner as Mob | null)?.def?.type === 'ender_dragon' && c.x + c.radius > pb[0] - 2 && c.x - c.radius < pb[3] + 2 && c.y + 0.5 > pb[1] - 2 && c.y < pb[4] + 2 && c.z + c.radius > pb[2] - 2 && c.z - c.radius < pb[5] + 2);
      if (cloud) {
        cloud.radius = Math.fround(cloud.radius - 0.5);
        g.sounds.play('item.bottle.fill_dragonbreath', 1, 1, [p.x, p.y, p.z]);
        g.vibes.post('fluid_pickup', p.x, p.y, p.z, g.mobs.player);
        this.fillResult({ id: 'dragon_breath', count: 1 });
        return 1;
      }
      const e = p.look(), h = g.clip(p.x, p.y + p.eyeHeight, p.z, e[0], e[1], e[2], g.reach, true);
      // (Level.mayInteract: not outside the world border)
      if (!h || !g.border.within(h.x, h.z) || (g.info.fluid[g.world.getState(h.x, h.y, h.z)] & 3) !== 1) return 0;
      g.sounds.play('item.bottle.fill', 1, 1, [p.x, p.y, p.z]);
      g.vibes.atBlock('fluid_pickup', h.x, h.y, h.z, g.mobs.player);
      this.fillResult({ id: 'potion', count: 1, potion: 'water' });
      return 1;
    }
    // EnderEyeItem.use: not at a portal frame; the eye flies off toward the nearest stronghold (found by the generator)
    if (held.id === 'ender_eye') {
      const p = g.player, e = p.look(), h = g.clip(p.x, p.y + p.eyeHeight, p.z, e[0], e[1], e[2], g.reach);
      if (h && g.blocks.name(h.state) === 'end_portal_frame') return 0;
      const hand = sv.inv.hand, slot = sv.inv.heldSlot, ids = g.worldgen.structureTags?.['minecraft:eye_of_ender_located'] ?? [];
      const x = p.x, y = p.y + p.height * 0.5, z = p.z;
      void g.world.ask({ type: 'locate', ids, x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }).then((r) => {
        const st = sv.inv.items[slot]; if (!r?.pos || !st || st.id !== 'ender_eye' || g.world !== w0) return;
        g.projectiles.throwEye(st, x, y, z, r.pos[0], r.pos[1], r.pos[2]);
        g.sounds.play('entity.ender_eye.launch', 1, 0.33 + Math.random() * (0.5 - 0.33), [p.x, p.y, p.z]);
        if (!sv.creative) { st.count--; if (st.count <= 0) sv.inv.items[slot] = null; }
      });
      const w0 = g.world; void hand;
      return 1;
    }
    // WindChargeItem.use: a wind charge thrown along the look, half a second before the next (the use_cooldown component)
    if (held.id === 'wind_charge') {
      if (sv.isOnCooldown(held.id)) return 0;
      const p = g.player;
      g.projectiles.throwWindCharge();
      g.sounds.play('entity.wind_charge.throw', 0.5, 0.4 / (Math.random() * 0.4 + 0.8), [p.x, p.y, p.z]);
      const cd = g.itemData.get(held.id, 'use_cooldown');
      if (cd) sv.addCooldown(held.id, Math.round((cd.seconds ?? 0) * 20));
      if (!sv.creative) sv.consumeHeld(1);
      return 1;
    }
    // SnowballItem, EggItem, EnderpearlItem, ExperienceBottleItem, ThrowablePotionItem: thrown from the hand with their sound
    const th = THROWABLE[held.id];
    if (th) {
      if (sv.isOnCooldown(held.id)) return 0;
      const p = g.player;
      g.sounds.play(th[0], 0.5, 0.4 / (Math.random() * 0.4 + 0.8), [p.x, p.y + p.eyeHeight, p.z]);
      g.projectiles.throwFromPlayer(held);
      // the use_cooldown component (ender pearls: a second)
      const cd = g.itemData.get(held.id, 'use_cooldown');
      if (cd) sv.addCooldown(held.id, Math.round((cd.seconds ?? 0) * 20));
      if (!sv.creative) sv.consumeHeld(1);
      return 1;
    }
    // MobBucketItem with no fluid (a sulfur cube bucket): aimed at a block (fluids are looked through), the cube comes out on
    // the face that was clicked, with the bucket's sound; an empty bucket is left (a creative player keeps the full one)
    if (held.id === 'sulfur_cube_bucket') {
      if (!sv.mayBuild) return 0;
      const p = g.player, e = p.look(), h = g.clip(p.x, p.y + p.eyeHeight, p.z, e[0], e[1], e[2], g.reach, false);
      if (!h) return 0;
      const x = h.x + DX[h.face], y = h.y + DY[h.face], z = h.z + DZ[h.face];
      g.sounds.play('item.bucket.empty_sulfur_cube', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
      this.releaseCube(held, x, y, z, g.mobs.player);
      if (!sv.creative) this.swapBucket('bucket');
      return 1;
    }
    // MobBucketItem: a bucket of fish pours its water and lets the fish out into it
    const fish = FISH_BUCKETS[held.id];
    const fluid = held.id === 'water_bucket' || fish ? 1 : held.id === 'lava_bucket' ? 2 : held.id === 'bucket' ? 0 : -1;
    // SpawnEggItem.use: aimed at the surface of a liquid, the mob appears in it
    const egg = fluid < 0 ? this.eggType(held) : null;
    if (egg && sv.mayBuild && g.mobs.canSpawnType(egg)) {
      const p0 = g.player, e0 = p0.look(), fh = g.clip(p0.x, p0.y + p0.eyeHeight, p0.z, e0[0], e0[1], e0[2], g.reach, true);
      if (!fh || !g.border.within(fh.x, fh.z) || !(g.info.flags[g.world.getState(fh.x, fh.y, fh.z)] & F.LIQUID)) return 0;
      if (!g.mobs.spawnFromEgg(egg, fh.x, fh.y, fh.z, false, false)) return 0;
      sv.consumeHeld();
      g.vibes.atBlock('entity_place', fh.x, fh.y, fh.z, g.mobs.player);
      return 1;
    }
    // Player.mayUseItemAt: adventure players pour and scoop nothing
    if (fluid < 0 || !sv.mayBuild) return 0;
    const p = g.player, e = p.look(), info = g.info, b = g.blocks, sim = g.sim;
    const h = g.clip(p.x, p.y + p.eyeHeight, p.z, e[0], e[1], e[2], g.reach, fluid === 0);
    // (Level.mayInteract: not at a block outside the world border)
    if (!h || !g.border.within(h.x, h.z)) return 0;
    const at = (x: number, y: number, z: number) => g.world.getState(x, y, z);
    if (fluid === 0) {
      // BucketPickup.pickupBlock: full fluid blocks and the water inside waterlogged blocks
      const got = this.scoopAt(h.x, h.y, h.z, [p.x, p.y, p.z]);
      if (!got) return 0;
      // BucketItem.use: FILLED_BUCKET with the bucket filled
      g.advancements.itemOnly('filled_bucket', { id: got, count: 1 });
      this.swapBucket(got);
      return 1;
    }
    // emptyContents: into the clicked block when it can hold water, else next to the clicked face
    let pouredAt: number[] | null = null;
    const pour = (x: number, y: number, z: number, direct: boolean): boolean => {
      const s = at(x, y, z), air = (info.flags[s] & F.AIR) !== 0, replace = (info.flags[s] & F.REPLACEABLE) !== 0 || !(info.flags[s] & F.SOLID);
      const container = fluid === 1 && b.hasProp(s, 'waterlogged') && b.get(s, 'waterlogged') === 'false' && !(info.isA(b.name(s), 'SlabBlock') && b.get(s, 'type') === 'double');
      if (!(air || ((replace || container) && (!g.input.shift || !direct)))) return direct ? pour(h.x + DX[h.face], h.y + DY[h.face], h.z + DZ[h.face], false) : false;
      if (fluid === 1 && this.evaporate(x, y, z)) { pouredAt = [x, y, z]; return true; }
      if (container) this.waterlog(x, y, z, s);
      else {
        if (replace && !air && !(info.flags[s] & F.LIQUID)) sim.destroyBlock(x, y, z, true);
        if (!sim.setBlock(x, y, z, b.id(fluid === 1 ? 'water' : 'lava'), 11) && (info.fluid[at(x, y, z)] & 4) === 0) return false;
      }
      g.sounds.play(fish ? 'item.bucket.empty_' + (BUCKET_SOUNDS[fish] ?? 'fish') : fluid === 1 ? 'item.bucket.empty' : 'item.bucket.empty_lava', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
      // BucketItem.emptyContents: GameEvent.FLUID_PLACE by the player
      g.vibes.post('fluid_place', x + 0.5, y + 0.5, z + 0.5, g.mobs.player);
      pouredAt = [x, y, z];
      return true;
    };
    const clicked = at(h.x, h.y, h.z), inClicked = fluid === 1 && b.hasProp(clicked, 'waterlogged');
    const ok = inClicked ? pour(h.x, h.y, h.z, true) : pour(h.x + DX[h.face], h.y + DY[h.face], h.z + DZ[h.face], true);
    if (!ok) return 0;
    if (fish && pouredAt) { const at = pouredAt as number[]; this.releaseFish(held, at[0], at[1], at[2], g.mobs.player); }
    // BucketItem.getEmptySuccessItem: an empty bucket back, except in creative where the full one stays
    if (!sv.creative) this.swapBucket('bucket');
    return 1;
  }
}
