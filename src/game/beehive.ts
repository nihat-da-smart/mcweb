// Beehives and bee nests (BeehiveBlock, BeehiveBlockEntity): up to three bees live in one. A bee stays inside for half a
// minute (two minutes when it brought nectar, which adds a level of honey) and comes out of the front unless that is
// blocked or it is night or raining. A full hive gives honeycomb to shears and honey to a bottle; without a campfire's
// smoke below, the bees inside come out angry, as they do when the hive is broken without silk touch.
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { ItemStack } from './items';
import { Bee } from './mobs/bee';
import type { Mob } from './mobs/entity';

/** BeehiveBlockEntity.Occupant: the bee's saved data, its ticks inside and how long it has to stay */
export interface BeeOccupant { data: any; ticks: number; min: number }
type Release = 'honey' | 'released' | 'emergency';
/** BeehiveBlockEntity.IGNORED_BEE_TAGS, as this port keeps a bee's data */
const IGNORED = ['stayOut', 'tsp', 'crops', 'hive', 'rolling', 'panic', 'homeR'];
const FACING: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };

export class Beehives {
  constructor(private game: Game) {}
  private isHive(state: number): boolean { return this.game.mobs.world.blockTag(state, 'beehives'); }
  /** the block entity of a hive, made when needed */
  entity(x: number, y: number, z: number): BlockEntity | null {
    const g = this.game; if (!this.isHive(g.world.getState(x, y, z))) return null;
    const e = g.survival.blockEntities.ensure(x, y, z); if (!e) return null;
    e.bees ??= [];
    return e;
  }
  /** BeehiveBlockEntity.isFireNearby: fire in the blocks around */
  fireNear(x: number, y: number, z: number): boolean {
    const w = this.game.world, b = this.game.blocks;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (b.name(w.getState(x + dx, y + dy, z + dz)) === 'fire') return true;
    return false;
  }
  /**
   * CampfireBlock.isSmokeyPos: a lit campfire up to five blocks below, unless something in between blocks a fence post's
   * worth of the way (then only a campfire right under that block counts)
   */
  sedated(x: number, y: number, z: number): boolean {
    const g = this.game, w = g.world, info = g.info, lit = (s: number) => g.mobs.world.blockTag(s, 'campfires') && g.blocks.get(s, 'lit') === 'true';
    for (let i = 1; i <= 5; i++) {
      const s = w.getState(x, y - i, z); if (lit(s)) return true;
      const sh = info.shapes[info.collision[s]];
      for (let k = 0; k < sh.length; k += 6) if (sh[k] < 0.625 && sh[k + 3] > 0.375 && sh[k + 2] < 0.625 && sh[k + 5] > 0.375 && sh[k + 1] < 1 && sh[k + 4] > 0) return lit(w.getState(x, y - i - 1, z));
    }
    return false;
  }
  /** BeehiveBlockEntity.addOccupant: the bee goes in (with its flower, now and then) and leaves the world */
  addOccupant(bee: Bee, x: number, y: number, z: number) {
    const g = this.game, e = this.entity(x, y, z); if (!e || e.bees!.length >= 3) return;
    if (g.player.vehicle === bee) g.mounts.dismount();
    bee.leash = null;
    const o = bee.save(), d: Record<string, unknown> = { ...o.d };
    for (const k of IGNORED) delete d[k];
    e.bees!.push({ data: { t: o.t, h: o.h, a: o.a, d, i: o.i, e: o.e }, ticks: 0, min: bee.hasNectar ? 2400 : 600 });
    if (bee.flower && (!e.flowerPos || Math.random() < 0.5)) e.flowerPos = bee.flower.slice();
    g.sounds.play('block.beehive.enter', 1, 1, [x, y, z]);
    g.vibes.atBlock('block_change', x, y, z, bee, g.world.getState(x, y, z));
    bee.removed = true;
    g.survival.blockEntities.changed(e);
  }
  /**
   * BeehiveBlockEntity.releaseOccupant: out of the front (not at night or in rain, nor with the front blocked, unless in an
   * emergency); nectar brought home becomes honey. The bee, or null when it stays in.
   */
  private releaseOne(x: number, y: number, z: number, state: number, occ: BeeOccupant, why: Release, flower: number[] | undefined): Mob | null {
    const g = this.game, w = g.world, b = g.blocks;
    if (why !== 'emergency' && g.env.get('gameplay/bees_stay_in_hive', 1)) return null;
    const [fx, fz] = FACING[b.get(state, 'facing') ?? 'north'] ?? [0, -1];
    const blocked = g.info.collision[w.getState(x + fx, y, z + fz)] !== 0;
    if (blocked && why !== 'emergency') return null;
    const m = g.mobs.fromSaved({ ...occ.data, p: [x + 0.5, y, z + 0.5], r: 0 });
    if (!m) return null;
    m.noGravity = true;
    if (m instanceof Bee) {
      m.hive = [x, y, z];
      // setBeeReleaseData: it grew up (or towards being ready to breed) while inside
      if (m.age < 0) m.age = Math.min(0, m.age + occ.ticks); else if (m.age > 0) m.age = Math.max(0, m.age - occ.ticks);
      if (flower && !m.flower && Math.random() < 0.9) m.flower = flower.slice();
      if (why === 'honey') {
        m.dropOffNectar();
        const cur = w.getState(x, y, z), lv = +(b.get(cur, 'honey_level') ?? 5);
        if (this.isHive(cur) && lv < 5) { let add = Math.floor(Math.random() * 100) === 0 ? 2 : 1; if (lv + add > 5) add--; g.sim.setBlock(x, y, z, b.with(cur, 'honey_level', String(lv + add)), 3); }
      }
    }
    const delta = blocked ? 0 : 0.55 + m.width / 2;
    m.setPos(x + 0.5 + delta * fx, y + 0.5 - m.height / 2, z + 0.5 + delta * fz);
    g.sounds.play('block.beehive.exit', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    g.vibes.atBlock('block_change', x, y, z, m, w.getState(x, y, z));
    return m;
  }
  /** BeehiveBlockEntity.releaseAllOccupants; with a player near (emptyAllLivingFromHive) the bees within four blocks go for them */
  releaseAll(e: BlockEntity, state: number, why: Release, player: boolean) {
    const g = this.game, out: Mob[] = [], keep: BeeOccupant[] = [];
    for (const o of e.bees ?? []) { const m = this.releaseOne(e.x, e.y, e.z, state, o, why, e.flowerPos); if (m) out.push(m); else keep.push(o); }
    e.bees = keep;
    if (out.length) g.survival.blockEntities.changed(e);
    if (!player) return;
    const p = g.player, calm = this.sedated(e.x, e.y, e.z);
    for (const m of out) if (m instanceof Bee && (p.x - m.x) ** 2 + (p.y - m.y) ** 2 + (p.z - m.z) ** 2 <= 16) { if (!calm) m.target = g.mobs.world.player; else m.stayOut = 400; }
  }
  /** BeehiveBlockEntity.serverTick: the bees that have stayed long enough come out; now and then the hum of work */
  tick(e: BlockEntity) {
    const g = this.game, state = g.world.getState(e.x, e.y, e.z);
    if (!this.isHive(state)) return;
    const list = e.bees ?? []; if (!list.length) return;
    let changed = false;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!(o.ticks++ > o.min)) continue;
      if (this.releaseOne(e.x, e.y, e.z, state, o, o.data?.d?.nectar ? 'honey' : 'released', e.flowerPos)) { list.splice(i--, 1); changed = true; }
    }
    if (changed) g.survival.blockEntities.changed(e);
    else g.world.markUnsaved(e.x, e.z);
    if (list.length && Math.random() < 0.005) g.sounds.play('block.beehive.work', 1, 1, [e.x + 0.5, e.y, e.z + 0.5]);
  }
  /** BeehiveBlock.angerNearbyBees: the bees around without a target go after the player, if the player is around too */
  angerNearby(x: number, y: number, z: number) {
    const g = this.game, p = g.player, box = [x - 8, y - 6, z - 8, x + 9, y + 7, z + 9];
    const pb = p.box(); if (g.survival.dead || !(pb[0] < box[3] && pb[3] > box[0] && pb[1] < box[4] && pb[4] > box[1] && pb[2] < box[5] && pb[5] > box[2])) return;
    for (const m of g.mobs.list) {
      if (!(m instanceof Bee) || !m.alive || m.target) continue;
      const q = m.box(); if (q[0] < box[3] && q[3] > box[0] && q[1] < box[4] && q[4] > box[1] && q[2] < box[5] && q[5] > box[2]) m.target = g.mobs.world.player;
    }
  }
  /**
   * BeehiveBlock.useItemOn: from a hive full of honey, shears take honeycomb and a bottle takes honey. Without smoke the bees
   * come out angry; with it the hive is just emptied. 1 when done, 0 when this item does nothing here.
   */
  useItemOn(x: number, y: number, z: number, state: number, held: ItemStack): number {
    const g = this.game, sv = g.survival, p = g.player, b = g.blocks;
    if (+(b.get(state, 'honey_level') ?? 0) < 5 || (held.id !== 'shears' && held.id !== 'glass_bottle')) return 0;
    sv.stats.award('used', held.id);
    if (held.id === 'shears') {
      for (const s of sv.loot.table('harvest/beehive', { state, x, y, z, tool: held, entity: true })) sv.entities.popResource(x, y, z, s);
      g.sounds.play('block.beehive.shear', 1, 1, [p.x, p.y, p.z]);
      sv.damageHeld(1);
      g.vibes.atBlock('shear', x, y, z, g.mobs.player);
    } else {
      // (the bottle is used up even in creative: the block takes the stack itself)
      held.count--;
      g.sounds.play('item.bottle.fill', 1, 1, [p.x, p.y, p.z]);
      const honey: ItemStack = { id: 'honey_bottle', count: 1 };
      if (held.count <= 0) sv.inv.items[sv.inv.heldSlot] = honey;
      else { sv.inv.add(honey); if (honey.count > 0) sv.throwItem(honey); }
      g.vibes.atBlock('fluid_pickup', x, y, z, g.mobs.player);
    }
    const e = this.entity(x, y, z);
    if (!this.sedated(x, y, z)) {
      if (e?.bees?.length) this.angerNearby(x, y, z);
      g.sim.setBlock(x, y, z, b.with(state, 'honey_level', '0'), 3);
      if (e) this.releaseAll(e, state, 'emergency', true);
    } else g.sim.setBlock(x, y, z, b.with(state, 'honey_level', '0'), 3);
    return 1;
  }
  /**
   * ShearsDispenseItemBehavior.tryShearBeehive: a dispenser's shears take the honeycomb of a hive full of honey, and the bees
   * come out (not angry)
   */
  dispenserShear(x: number, y: number, z: number, state: number): boolean {
    const g = this.game, sv = g.survival, b = g.blocks;
    if (!g.mobs.world.blockTag(state, 'beehives') || +(b.get(state, 'honey_level') ?? 0) < 5) return false;
    g.sounds.play('block.beehive.shear', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    for (const s of sv.loot.table('harvest/beehive', { state, x, y, z, tool: { id: 'shears', count: 1 }, entity: false })) sv.entities.popResource(x, y, z, s);
    const e = this.entity(x, y, z);
    g.sim.setBlock(x, y, z, b.with(state, 'honey_level', '0'), 3);
    if (e) this.releaseAll(e, state, 'released', false);
    return true;
  }
  /**
   * the glass bottle's behaviour in a dispenser (DispenseItemBehavior.bootStrap): a hive full of honey in front is emptied
   * (BeehiveBlock.releaseBeesAndResetHoneyLevel, its bees released, not angry); the caller bottles the honey
   */
  dispenserBottle(x: number, y: number, z: number, state: number): boolean {
    const g = this.game, b = g.blocks;
    if (!g.mobs.world.blockTag(state, 'beehives') || +(b.get(state, 'honey_level') ?? 0) < 5) return false;
    const e = this.entity(x, y, z);
    g.sim.setBlock(x, y, z, b.with(state, 'honey_level', '0'), 3);
    if (e) this.releaseAll(e, state, 'released', false);
    return true;
  }
  /** BeehiveBlock.playerDestroy: broken without silk touch, the bees burst out and the ones around turn on the player */
  playerDestroy(x: number, y: number, z: number, state: number, e: BlockEntity | null, tool: ItemStack | null) {
    if (!e) return;
    if (!tool?.ench?.silk_touch) { this.releaseAll(e, state, 'emergency', true); this.angerNearby(x, y, z); }
    // BEE_NEST_DESTROYED with the bees still inside
    this.game.advancements.beeNestDestroyed(state, tool, e.bees?.length ?? 0);
  }
  /**
   * BeehiveBlock.playerWillDestroy: a creative player breaking a hive with bees or honey still gets it, bees, honey and all
   * (dropped at the block's corner)
   */
  creativeDrop(x: number, y: number, z: number, state: number, e: BlockEntity | null) {
    if (!this.game.rules.blockDrops) return;
    const g = this.game, honey = +(g.blocks.get(state, 'honey_level') ?? 0), bees = e?.bees ?? [];
    if (!bees.length && honey <= 0) return;
    const st: ItemStack = { id: g.blocks.name(state), count: 1, bees: bees.map((o) => JSON.parse(JSON.stringify(o))), blockState: { honey_level: String(honey) } };
    g.survival.entities.spawn(x, y, z, st, undefined, undefined, undefined, 10);
  }
  /** BeehiveBlock.updateShape: fire next to the hive drives the bees out */
  fireNext(x: number, y: number, z: number) {
    const g = this.game, e = g.survival.blockEntities.get(x, y, z); if (!e?.bees?.length) return;
    this.releaseAll(e, g.world.getState(x, y, z), 'emergency', false);
  }
  /**
   * BeehiveBlock.animateTick (trySpawnDripParticles): honey drips from under a full hive, seven times in ten, unless a full
   * block or a fluid is below it
   */
  animate(x: number, y: number, z: number, state: number) {
    const g = this.game, b = g.blocks, w = g.world, info = g.info;
    if (+(b.get(state, 'honey_level') ?? 0) < 5 || Math.fround(Math.random()) < 0.3) return;
    const below = w.getState(x, y - 1, z), sh = info.shapes[info.collision[below]] ?? [];
    let top = -Infinity; for (let k = 0; k < sh.length; k += 6) top = Math.max(top, sh[k + 4]);
    const full = sh.length === 6 && sh[0] === 0 && sh[1] === 0 && sh[2] === 0 && sh[3] === 1 && sh[4] === 1 && sh[5] === 1;
    if ((top < 1 || !full) && !(info.fluid[below] & 3)) g.effects.spawn('dripping_honey', x + Math.random(), y - 0.05, z + Math.random());
  }
}
