// Copper golems (CopperGolem, CopperGolemAi, TransportItemsBetweenContainers): built from a block of copper under a carved
// pumpkin, the copper becoming a copper chest. They carry items, sixteen at a time, out of copper chests and into chests and
// trapped chests within 32 blocks that are empty or hold the same item, opening each chest for three seconds. They weather
// like the copper they are made of (a stage every 21 to 23 days unless waxed) and, fully oxidized, may stand still for good
// as a statue; an axe scrapes them back, honeycomb waxes them, lightning cleans them. An iron golem may give one a poppy
// for its antenna, which shears take off again; a player with an empty hand takes what one carries.
import type { MobDef, MobWorld, HurtSource } from './entity';
import { BrainMob, trackBlock } from './piglin';
import { PT } from './path';
import type { ItemStack } from '../items';

const f = Math.fround;
/** CopperGolemState: what its animation shows */
export type GolemState = 'idle' | 'getting_item' | 'getting_no_item' | 'dropping_item' | 'dropping_no_item';
/** CopperGolemOxidationLevels: the sound events of each stage of weathering */
const LEVEL = ['copper_golem', 'copper_golem', 'copper_golem_weathered', 'copper_golem_oxidized'];
/** CopperGolemStatueBlock.Pose */
const POSES = ['standing', 'sitting', 'running', 'star'];
const WAXED = -2, UNSET = -1;

/** a chest as a golem sees it (ChestBlock.getContainer: the halves of a double chest as one, the right half first) */
export interface GolemContainer { size: number; get(i: number): ItemStack | null; set(i: number, s: ItemStack | null): void; changed(): void; parts: number[][] }
/** what golems need from the game */
export interface CopperGolemHooks {
  /** the blocks with a ChestBlockEntity (chests, trapped chests, copper chests) in a box of block positions, of loaded chunks */
  chests(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[][];
  /** the container of a chest block, null when it (or its other half) cannot open (ChestBlock.isChestBlockedAt) */
  container(x: number, y: number, z: number): GolemContainer | null;
  /** the block entity at a position (to know whether the chest is still the same one) */
  blockEntity(x: number, y: number, z: number): unknown;
  /** ChestBlock.isChestBlockedAt */
  blocked(x: number, y: number, z: number): boolean;
  /** ChestBlockEntity.startOpen and stopOpen by a golem, and ContainerOpenersCounter.getEntitiesWithContainerOpen */
  startOpen(x: number, y: number, z: number, g: CopperGolem): void; stopOpen(x: number, y: number, z: number, g: CopperGolem): void;
  users(x: number, y: number, z: number): number;
  /** Level.clip with Block.COLLIDER and no fluids: the block a line runs into first, or null */
  clipBlock(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] | null;
  /** the statue put in its place (CopperGolemStatueBlockEntity.createStatue: it keeps the golem's name); false when it could not be */
  statue(g: CopperGolem, x: number, y: number, z: number, state: number): boolean;
  /** Leashable.dropLeash */
  dropLeash(g: CopperGolem): void;
}

export class CopperGolem extends BrainMob {
  /** DATA_COPPER_GOLEM_STATE (not saved) */
  state: GolemState = 'idle';
  /** the chest it has open (ContainerUser) */
  private openedChest: number[] | null = null;
  /** lastLightningBoltUUID */
  private lastBolt: unknown = null;
  /** the client's animation states: the tick each started (AnimationState), and when the next idle head spin starts */
  anim: Partial<Record<'idle' | 'getItem' | 'getNoItem' | 'dropItem' | 'dropNoItem', number>> = {};
  private idleStart = 0;
  private transport = new TransportItems(this);
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.nav.setRequiredPathLength(48); this.nav.canOpenDoors = true;
    this.data.persistent = true;
    this.malusOverride.set(PT.FIRE_IN_NEIGHBOR, 16); this.malusOverride.set(PT.DAMAGING_IN_NEIGHBOR, 16); this.malusOverride.set(PT.FIRE, -1);
    this.mem.set('transport_items_cooldown_ticks', true, 60 + this.rnd.int(40));
  }
  get hooks(): CopperGolemHooks | undefined { return this.world.golems; }
  /** DATA_WEATHER_STATE (weather_state): 0 unaffected, 1 exposed, 2 weathered, 3 oxidized */
  get weather(): number { return (this.data.weather as number | undefined) ?? 0; }
  set weather(v: number) { this.data.weather = v || undefined; }
  /** next_weather_age: the game tick it weathers on (-1 not set yet, -2 waxed, 0 oxidized for good) */
  get nextWeather(): number { return (this.data.nextWeather as number | undefined) ?? UNSET; }
  set nextWeather(v: number) { this.data.nextWeather = v === UNSET ? undefined : v; }
  get waxed(): boolean { return this.nextWeather === WAXED; }
  /** the poppy on its antenna (EquipmentSlot.SADDLE) */
  get antenna(): ItemStack | null { return (this.data.antenna as ItemStack | undefined) ?? null; }
  set antenna(s: ItemStack | null) { this.data.antenna = s ?? undefined; }
  get handStack(): ItemStack | null { return this.hand ? (this.data.handStack as ItemStack | undefined) ?? { id: this.hand, count: 1 } : null; }
  setHand(s: ItemStack | null) { this.hand = s && s.count > 0 ? s.id : null; this.data.handStack = s && s.count > 0 ? s : undefined; this.data.handEnch = s?.ench ? { ...s.ench } : undefined; }
  despawns(): boolean { return false; }
  /** CopperGolem.getLeashOffset: on its middle, at three quarters of its eyes */
  leashOffset(): number[] { return [0, 0.75 * this.eyeHeight, 0]; }

  // ---------------- ContainerUser
  setOpenedChest(p: number[]) { this.openedChest = p; }
  clearOpenedChest() { this.openedChest = null; }
  /** CopperGolem.hasContainerOpen: the chest it opened, or the other half of it */
  hasContainerOpen(x: number, y: number, z: number): boolean {
    const p = this.openedChest; if (!p) return false;
    if (p[0] === x && p[1] === y && p[2] === z) return true;
    const o = connectedChest(this.world, this.world.getState(p[0], p[1], p[2]), p[0], p[1], p[2]);
    return !!o && o[0] === x && o[1] === y && o[2] === z;
  }
  containerRange(): number { return 3; }

  // ---------------- the brain (CopperGolemAi)
  protected sense() { this.mem.set('hurt_by', this.recentDamage() ?? undefined); }
  protected think() {
    const M = this.mem, now = this.world.gameTime();
    // ---- core: AnimalPanic (1.5), InteractWithDoor (LookAtTargetSink and MoveToTargetSink run after the behaviours)
    this.animalPanic(now, 1.5);
    this.doors();
    // ---- idle: TransportItemsBetweenContainers, SetEntityLookTargetSometimes (players within six blocks, every 40 to 80
    // ticks), and while the transport cools down and it walks nowhere a little stroll or a pause
    this.transport.run();
    this.lookAtPlayerSometimes(6, 40, 80);
    if (!M.has('walk_target') && M.has('transport_items_cooldown_ticks')) this.runOne('idle', [[1, () => this.stroll(1, 2, 2)], [1, [30, 60]]]);
  }
  /** the transport needs no other memory: what is left of it when a golem is loaded (nothing) */

  // ---------------- every tick
  tick() {
    super.tick();
    if (this.removed) return;
    if (!this.noAi) this.setupAnimationStates();
    this.updateWeathering();
  }
  /** CopperGolem.setupAnimationStates (on the client): every ten to twelve seconds of idling the head spins, with a sound */
  private setupAnimationStates() {
    const a = this.anim, t = this.tickCount;
    if (this.state === 'idle') {
      a.getItem = a.getNoItem = a.dropItem = a.dropNoItem = undefined;
      if (this.idleStart === t) a.idle = t;
      else if (this.idleStart === 0) this.idleStart = t + 200 + this.rnd.int(40);
      if (t === this.idleStart + 10) { this.playSound(`entity.${LEVEL[this.weather]}.spin`, 1, 1); this.idleStart = 0; }
      return;
    }
    a.idle = undefined; this.idleStart = 0;
    const k = this.state === 'getting_item' ? 'getItem' : this.state === 'getting_no_item' ? 'getNoItem' : this.state === 'dropping_item' ? 'dropItem' : 'dropNoItem';
    for (const o of ['getItem', 'getNoItem', 'dropItem', 'dropNoItem'] as const) if (o !== k) a[o] = undefined;
    a[k] ??= t;
  }
  /**
   * CopperGolem.updateWeathering: a stage on every 504000 to 552000 ticks (unless waxed); fully oxidized, standing in air, it
   * may turn into a statue (0.58 % of the ticks)
   */
  private updateWeathering() {
    const w = this.world, now = w.gameTime(), next = this.nextWeather;
    if (next === WAXED) return;
    if (next === UNSET) { this.nextWeather = now + 504000 + this.rnd.int(48001); return; }
    const oxidized = this.weather === 3;
    if (now >= next && !oxidized) {
      const ns = this.weather + 1;
      this.weather = ns;
      this.nextWeather = ns === 3 ? 0 : next + 504000 + this.rnd.int(48001);
    }
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (oxidized && w.info.flags[w.getState(bx, by, bz)] & 1 && this.rnd.float() <= f(0.0058)) this.turnToStatue(bx, by, bz);
  }
  /**
   * CopperGolem.turnToStatue: an oxidized statue in a pose at random, facing the way it looked, with its name; what it carried
   * (the item from a chest, the poppy) drops, and its lead
   */
  private turnToStatue(x: number, y: number, z: number) {
    const w = this.world, h = this.hooks; if (!h) return;
    const facing = ['south', 'west', 'north', 'east'][Math.floor(this.yRot / 90 + 0.5) & 3];
    const st = w.blocks.id('oxidized_copper_golem_statue', { facing, copper_golem_pose: POSES[this.rnd.int(4)], waterlogged: 'false' });
    if (!h.statue(this, x, y, z, st)) return;
    this.dropPreserved();
    this.removed = true;
    this.playSound('entity.copper_golem_become_statue', 1, 1);
    if (this.leash) h.dropLeash(this);
  }
  /** Mob.dropPreservedEquipment: what it is sure to drop (what it took from a chest, a poppy given to it) */
  private dropPreserved() {
    const w = this.world, held = this.handStack, ant = this.antenna;
    if (held && (this.data.gearDrop as boolean[] | undefined)?.[4]) { this.setHand(null); w.spawnItem(this.x, this.y, this.z, held); }
    if (ant && this.data.antennaDrop) { this.antenna = null; w.spawnItem(this.x, this.y, this.z, ant); }
  }
  protected die() {
    super.die();
    // CopperGolem.dropEquipment: the poppy goes too
    this.dropPreserved();
  }
  /** CopperGolem.spawn: the stage of the copper it was built from, and its sound */
  spawnWith(weather: number) { this.weather = weather; this.playSpawnSound(); }
  playSpawnSound() { this.playSound('entity.copper_golem.spawn', 1, 1); }
  /** CopperGolem.actuallyHurt: a blow ends what it was doing at a chest */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src);
    if (r) this.state = 'idle';
    return r;
  }
  /** CopperGolem.playStepSound: the steps of its stage, at full volume */
  protected playStepSound() { this.playSound(`entity.${LEVEL[this.weather]}.step`, 1, 1); }
  /** CopperGolem.thunderHit: once for each bolt it is cleaned a stage (26.4: not a waxed one) */
  thunderHit(bolt: unknown) {
    if (bolt === this.lastBolt) return;
    this.lastBolt = bolt;
    if (this.weather > 0 && !this.waxed) { this.nextWeather = UNSET; this.weather = this.weather - 1; }
  }
  /** Shearable.readyForShearing: a poppy (shearable_from_copper_golem) on the antenna */
  readyForShearing(): boolean { const a = this.antenna; return !!a && this.world.inTag(a.id, 'shearable_from_copper_golem'); }
  /** CopperGolem.shear: the antenna's flower drops, from a block and a half up */
  shear() {
    this.playSound('entity.copper_golem.shear', 1, 1);
    const a = this.antenna; this.antenna = null; this.data.antennaDrop = undefined;
    if (a) this.world.spawnItem(this.x, this.y + 1.5, this.z, a);
  }
  /** OfferFlowerGoal.stop: the poppy an iron golem held out goes onto the antenna, sure to drop */
  takeFlower() { if (this.antenna) return; this.antenna = { id: 'poppy', count: 1 }; this.data.antennaDrop = true; }
  /**
   * CopperGolem.mobInteract: an empty hand takes what it carries (thrown to the player); shears take the poppy; honeycomb waxes
   * it, an axe takes the wax off or scrapes it back a stage. 'pass' when nothing happened
   */
  interactWith(held: ItemStack | null, axe: boolean, playerPos: number[]): 'pass' | 'take' | 'shear' | 'wax' | 'unwax' | 'scrape' {
    const w = this.world;
    if (!held && this.hand) {
      // BehaviorUtils.throwItem: from 0.3 under its eyes, towards the player's feet at 0.3 a tick
      const s = this.handStack!; this.setHand(null);
      let dx = playerPos[0] - this.x, dy = playerPos[1] - this.y, dz = playerPos[2] - this.z; const l = Math.hypot(dx, dy, dz) || 1;
      dx = (dx / l) * f(0.3); dy = (dy / l) * f(0.3); dz = (dz / l) * f(0.3);
      w.villagers?.throwItem(this.x, this.eyeY - f(0.3), this.z, s, dx, dy, dz);
      return 'take';
    }
    if (held?.id === 'shears' && this.readyForShearing()) { this.shear(); return 'shear'; }
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (held?.id === 'honeycomb' && !this.waxed) {
      w.levelEvent?.(3003, bx, by, bz);
      w.sound('item.honeycomb.wax_on', bx + 0.5, by + 0.5, bz + 0.5, 1, 1);
      this.nextWeather = WAXED;
      return 'wax';
    }
    if (axe && this.waxed) {
      this.playSound('item.axe.scrape', 1, 1); w.levelEvent?.(3004, bx, by, bz);
      this.nextWeather = UNSET;
      return 'unwax';
    }
    if (axe && this.weather > 0) {
      this.playSound('item.axe.scrape', 1, 1); w.levelEvent?.(3005, bx, by, bz);
      this.nextWeather = UNSET; this.weather = this.weather - 1;
      return 'scrape';
    }
    return 'pass';
  }
}

/** ChestBlock.getConnectedBlockPos: the other half of a double chest (null for a single chest or anything else) */
export function connectedChest(w: MobWorld, s: number, x: number, y: number, z: number): number[] | null {
  const b = w.blocks, type = b.get(s, 'type');
  if (!type || type === 'single' || !w.info.isA(b.name(s), 'ChestBlock')) return null;
  const fi = ['north', 'east', 'south', 'west'].indexOf(b.get(s, 'facing')!), d = [[0, -1], [1, 0], [0, 1], [-1, 0]][(fi + (type === 'left' ? 1 : 3)) & 3];
  return [x + d[0], y, z + d[1]];
}

type TState = 'travelling' | 'queuing' | 'interacting';
type Interaction = 'pickup_item' | 'pickup_no_item' | 'place_item' | 'place_no_item';
interface Target { x: number; y: number; z: number; state: number; be: unknown; c: GolemContainer }
const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
/** the golem's state and sound for each interaction (CopperGolemAi.getTargetReachedInteractions) */
const ON_REACHED: Record<Interaction, [GolemState, string]> = {
  pickup_item: ['getting_item', 'entity.copper_golem.no_item_get'], pickup_no_item: ['getting_no_item', 'entity.copper_golem.no_item_no_get'],
  place_item: ['dropping_item', 'entity.copper_golem.item_drop'], place_no_item: ['dropping_no_item', 'entity.copper_golem.item_no_drop'],
};

/**
 * TransportItemsBetweenContainers (speed 1, copper chests to chests and trapped chests, 32 blocks across and 8 up or down):
 * with nothing in hand it looks for the nearest copper chest it has not tried lately, else for the nearest chest; it walks
 * there, waits while someone else has it open, and spends three seconds at it with the lid up before it takes or leaves the
 * items. Ten chests tried (or fifty it could not reach) without luck, or none at all, and it rests seven seconds.
 */
class TransportItems {
  private target: Target | null = null;
  private state: TState = 'travelling';
  private interaction: Interaction | null = null;
  private ticks = 0;
  private running = false;
  constructor(private g: CopperGolem) {}
  /** Behavior.tryStart and tickOrStop: it runs while it does not cool down, panic or hang on a lead */
  run() {
    const g = this.g, M = g.mem;
    const can = !M.has('transport_items_cooldown_ticks') && !M.has('is_panicking') && !g.leash && !!g.hooks;
    if (!this.running) { if (!can) return; this.running = true; g.nav.belowSurface = true; }
    else if (!can) { this.running = false; this.stop(); return; }
    this.tick();
  }
  private stop() { this.onStartTravelling(); this.g.nav.belowSurface = false; }
  private tick() {
    const updated = this.updateInvalidTarget();
    if (!this.target) { this.stop(); return; }
    if (updated) return;
    const t = this.target;
    if (this.state === 'queuing') this.onQueuing(t);
    if (this.state === 'travelling') this.onTravel(t);
    if (this.state === 'interacting') this.onReached(t);
  }
  private updateInvalidTarget(): boolean {
    if (this.hasValidTarget()) return false;
    this.stopTargeting();
    const t = this.findTarget();
    if (t) { this.target = t; this.onStartTravelling(); this.setVisited(t); return true; }
    this.enterCooldown();
    return true;
  }
  private onQueuing(t: Target) { if (!this.anotherInteracting(t)) this.resumeTravelling(); }
  private onTravel(t: Target) {
    const c = this.centre();
    if (this.within(3, t, c) && this.anotherInteracting(t)) this.startQueuing();
    else if (this.within(this.range(), t, c)) this.startInteraction(t);
    else this.walkTowards();
  }
  private onReached(t: Target) {
    if (!this.within(2, t, this.centre())) { this.onStartTravelling(); return; }
    this.ticks++;
    this.onTargetInteraction(t);
    if (this.ticks >= 60) {
      const picking = this.picking();
      if (picking) { if (!this.isEmpty(t.c)) this.pickUp(t.c); else this.stopTargeting(); }
      else if (this.canLeave(t.c)) this.putDown(t.c); else this.stopTargeting();
      this.onStartTravelling();
    }
  }
  private startQueuing() { this.stopInPlace(); this.state = 'queuing'; }
  private resumeTravelling() { this.state = 'travelling'; this.walkTowards(); }
  /** BehaviorUtils.setWalkAndLookTargetMemories: at the chest, at speed 1 */
  private walkTowards() { const t = this.target; if (t) this.g.walkAndLook(trackBlock(t.x, t.y, t.z), 1, 0); }
  private startInteraction(t: Target) {
    this.interaction = this.picking() ? (!this.isEmpty(t.c) ? 'pickup_item' : 'pickup_no_item') : this.canLeave(t.c) ? 'place_item' : 'place_no_item';
    this.state = 'interacting';
  }
  private onStartTravelling() {
    // CopperGolemAi.onTravelling: no chest open any more, and the idle look
    this.g.clearOpenedChest(); this.g.state = 'idle';
    this.state = 'travelling'; this.interaction = null; this.ticks = 0;
  }
  /** looking at the chest, standing still, the golem's part of the interaction (CopperGolemAi.onReachedTargetInteraction) */
  private onTargetInteraction(t: Target) {
    const g = this.g, h = g.hooks!;
    g.setLook(trackBlock(t.x, t.y, t.z));
    this.stopInPlace();
    const i = this.interaction; if (!i) return;
    const [st, sound] = ON_REACHED[i];
    if (this.ticks === 1) { for (const p of t.c.parts) h.startOpen(p[0], p[1], p[2], g); g.setOpenedChest([t.x, t.y, t.z]); g.state = st; }
    if (this.ticks === 9) g.playSound(sound, 1, 1);
    if (this.ticks === 60) { if (t.c.parts.some((p) => g.hasContainerOpen(p[0], p[1], p[2]))) for (const p of t.c.parts) h.stopOpen(p[0], p[1], p[2], g); g.clearOpenedChest(); }
  }
  private stopInPlace() { const g = this.g; g.nav.stop(); g.xxa = 0; g.yya = 0; g.setSpeed(0); g.vx = 0; g.vz = 0; }
  private picking(): boolean { return !this.g.hand; }
  private isEmpty(c: GolemContainer): boolean { for (let i = 0; i < c.size; i++) if (c.get(i)) return false; return true; }
  /** matchesLeavingItemsRequirement: an empty chest, or one that holds the same item */
  private canLeave(c: GolemContainer): boolean {
    if (this.isEmpty(c)) return true;
    const id = this.g.hand; for (let i = 0; i < c.size; i++) if (c.get(i)?.id === id) return true;
    return false;
  }
  /** pickUpItems: up to sixteen of the first stack in it, sure to drop when it dies */
  private pickUp(c: GolemContainer) {
    const g = this.g;
    for (let i = 0; i < c.size; i++) {
      const s = c.get(i); if (!s) continue;
      const n = Math.min(s.count, 16), taken: ItemStack = { ...s, count: n };
      if (s.count - n <= 0) c.set(i, null); else c.set(i, { ...s, count: s.count - n });
      g.setHand(taken);
      ((g.data.gearDrop ??= [false, false, false, false, false, false]) as boolean[])[4] = true;
      break;
    }
    c.changed();
    this.clearAfterFound();
  }
  /** putDownItem: into the first empty slot, or onto the stacks of the same item it fills up on the way */
  private putDown(c: GolemContainer) {
    const g = this.g, w = g.world, hand = g.handStack!; let left: ItemStack | null = { ...hand };
    for (let i = 0; i < c.size && left; i++) {
      const s = c.get(i);
      if (!s) { c.set(i, left); left = null; break; }
      const max = w.itemData.get(s.id, 'max_stack_size') ?? 64, same = w.sameStack ? w.sameStack(s, left) : s.id === left.id;
      if (same && s.count < max) {
        const room = max - s.count, add = Math.min(room, left.count);
        c.set(i, { ...s, count: s.count + add });
        // (the hand loses as much as there was room for: what is left can only be nothing then)
        const rest: number = left.count - room; left = rest > 0 ? { ...left, count: rest } : null;
      }
    }
    c.changed();
    g.setHand(left);
    if (!left) { if (g.data.gearDrop) (g.data.gearDrop as boolean[])[4] = false; this.clearAfterFound(); } else this.stopTargeting();
  }

  // ---------------- choosing a chest
  private hasValidTarget(): boolean {
    const t = this.target, h = this.g.hooks!;
    const ok = !!t && this.wanted(t.state) && h.blockEntity(t.x, t.y, t.z) === t.be;
    if (ok && !h.blocked(t.x, t.y, t.z)) {
      if (this.state !== 'travelling') return true;
      if (this.validTravellingPath(t)) return true;
      this.markUnreachable(t);
    }
    return false;
  }
  /** a path there (the one followed, or a new one): from its end the chest is close and one of its sides in sight */
  private validTravellingPath(t: Target): boolean {
    const g = this.g, path = g.nav.path ?? g.nav.createPath(t.x, t.y, t.z, 0), end = path?.endNode;
    const from = end ? [end.x + 0.5, end.y + g.height / 2, end.z + 0.5] : this.centre();
    const canReach = this.within(this.range(), t, from);
    return (!path && !canReach) || (canReach && this.seesASide(t, from));
  }
  /** canSeeAnyTargetSide: a line from there to the middle of one of the chest's faces runs into the chest first */
  private seesASide(t: Target, from: number[]): boolean {
    const h = this.g.hooks!;
    for (const [dx, dy, dz] of [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]) {
      const hit = h.clipBlock(from[0], from[1], from[2], t.x + 0.5 + dx * 0.5, t.y + 0.5 + dy * 0.5, t.z + 0.5 + dz * 0.5);
      if (hit && hit[0] === t.x && hit[1] === t.y && hit[2] === t.z) return true;
    }
    return false;
  }
  /** getTransportTarget: the nearest chest of the wanted kind in the search box that it has not tried lately */
  private findTarget(): Target | null {
    const g = this.g, h = g.hooks!, bx = Math.floor(g.x), by = Math.floor(g.y), bz = Math.floor(g.z);
    // (a golem that rides something looks only a block around)
    const hr = g.vehicle ? 1 : 32, vr = g.vehicle ? 1 : 8;
    const visited = this.visited(), unreachable = this.unreachable();
    let best: Target | null = null, bd = f(3.4028235e38);
    for (const [x, y, z] of h.chests(bx - hr, by - vr, bz - hr, bx + hr, by + vr, bz + hr)) {
      const d = (x + 0.5 - g.x) ** 2 + (y + 0.5 - g.y) ** 2 + (z + 0.5 - g.z) ** 2;
      if (!(d < bd)) continue;
      const c = h.container(x, y, z); if (!c) continue;
      const state = g.world.getState(x, y, z);
      if (!this.wanted(state) || c.parts.some((p) => visited.has(key(p[0], p[1], p[2])) || unreachable.has(key(p[0], p[1], p[2])))) continue;
      best = { x, y, z, state, be: h.blockEntity(x, y, z), c }; bd = d;
    }
    return best;
  }
  /** copper chests while it has nothing in hand, chests and trapped chests while it carries something */
  private wanted(s: number): boolean {
    const w = this.g.world, name = w.blocks.name(s);
    return this.picking() ? w.blockTag(s, 'copper_chests') : name === 'chest' || name === 'trapped_chest';
  }
  /** isWithinTargetDistance: its box (at a point) touches the chest's collision box grown by a distance across and half a block up and down */
  private within(dist: number, t: Target, from: number[]): boolean {
    const w = this.g.world, sh = w.info.shapes[w.info.collision[t.state]];
    if (!sh || !sh.length) return false;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < sh.length; i += 6) { x0 = Math.min(x0, sh[i]); y0 = Math.min(y0, sh[i + 1]); z0 = Math.min(z0, sh[i + 2]); x1 = Math.max(x1, sh[i + 3]); y1 = Math.max(y1, sh[i + 4]); z1 = Math.max(z1, sh[i + 5]); }
    const hw = this.g.width / 2, hh = this.g.height / 2;
    return t.x + x0 - dist < from[0] + hw && t.x + x1 + dist > from[0] - hw && t.y + y0 - 0.5 < from[1] + hh && t.y + y1 + 0.5 > from[1] - hh && t.z + z0 - dist < from[2] + hw && t.z + z1 + dist > from[2] - hw;
  }
  /** getInteractionRange: a block once the path is walked, else half a block */
  private range(): number { const p = this.g.nav.path; return p && p.isDone() ? 1 : 0.5; }
  private centre(): number[] { const g = this.g; return [g.x, g.y + g.height / 2, g.z]; }
  /** isAnotherMobInteractingWithTarget: someone has the chest (or its other half) open */
  private anotherInteracting(t: Target): boolean {
    const h = this.g.hooks!, w = this.g.world, parts = [[t.x, t.y, t.z]], o = connectedChest(w, t.state, t.x, t.y, t.z);
    if (o && h.blockEntity(o[0], o[1], o[2])) parts.push(o);
    return parts.some((p) => h.users(p[0], p[1], p[2]) > 0);
  }

  // ---------------- the memories of where it tried
  private visited(): Set<string> { return this.g.mem.get<Set<string>>('visited_block_positions') ?? new Set(); }
  private unreachable(): Set<string> { return this.g.mem.get<Set<string>>('unreachable_transport_block_positions') ?? new Set(); }
  /** setVisitedBlockPos: remembered for five minutes; more than ten and it rests */
  private setVisited(t: Target) {
    const v = new Set(this.visited()); v.add(key(t.x, t.y, t.z));
    if (v.size > 10) this.enterCooldown(); else this.g.mem.set('visited_block_positions', v, 6000);
  }
  /** markVisitedBlockPosAsUnreachable: more than fifty and it rests */
  private markUnreachable(t: Target) {
    const k = key(t.x, t.y, t.z), v = new Set(this.visited()), u = new Set(this.unreachable());
    v.delete(k); u.add(k);
    if (u.size > 50) this.enterCooldown();
    else { this.g.mem.set('visited_block_positions', v, 6000); this.g.mem.set('unreachable_transport_block_positions', u, 6000); }
  }
  private stopTargeting() { const g = this.g; this.ticks = 0; this.target = null; g.nav.stop(); g.mem.erase('walk_target'); }
  private clearAfterFound() { this.stopTargeting(); this.g.mem.erase('visited_block_positions'); this.g.mem.erase('unreachable_transport_block_positions'); }
  /** enterCooldownAfterNoMatchingTargetFound: seven seconds of rest, and everything tried is forgotten */
  private enterCooldown() { this.clearAfterFound(); this.g.mem.set('transport_items_cooldown_ticks', true, 140); }
}

export function copperGolem(): MobDef {
  return {
    type: 'copper_golem', width: 0.49, height: 0.98, eye: 0.8125, babyWidth: 0.49, babyHeight: 0.98, babyEye: 0.8125,
    maxHealth: 12, speed: 0.2, stepHeight: 1, shadow: 0.5, category: 'misc', ageable: false, food: '',
    sounds: { ambient: '', hurt: 'entity.copper_golem.hurt', death: 'entity.copper_golem.death', step: 'entity.copper_golem.step' },
    // CopperGolemOxidationLevels: the hurt and death sounds of its stage
    sound: (m, kind) => (kind === 'ambient' ? undefined : `entity.${LEVEL[(m as CopperGolem).weather]}.${kind}`),
    create: (w, d) => new CopperGolem(w, d),
    // CopperGolem.finalizeSpawn: its sound
    finalize: (m) => (m as CopperGolem).playSpawnSound(),
    goals: () => {},
  };
}
