// Allays (Allay, AllayAi, GoToWantedItem, GoAndGiveItemsToTarget, StayCloseToTarget): small blue spirits that fly about.
// Given an item they fetch more of it that lies within 32 blocks and bring it to the player who gave it, or to the note block
// they heard last (for thirty seconds after it played); they dance to a jukebox nearby, and an amethyst shard given to a
// dancing one makes another (both then wait five minutes). They heal themselves, the player they like cannot hurt them, and
// they never despawn.
import type { MobDef, MobWorld, HurtSource, Target } from './entity';
import { blockWithin } from '../worldborder';
import { BrainMob, trackEntity, trackBlock, trackerPos, type Tracker } from './piglin';
import { FlyingMoveControl } from './nav';
import type { ItemStack } from '../items';
import type { GroundItem } from './villager';

const f = Math.fround;
/** Allay.THROW_SOUND_PITCHES */
const THROW_PITCHES = [0.5625, 0.625, 0.75, 0.9375, 1, 1, 1.125, 1.25, 1.5, 1.875, 2, 2.25, 2.5, 3, 3.75, 4].map(f);
/** ItemEntity's eyes */
const ITEM_EYE = 0.2125;

export class Allay extends BrainMob {
  // the client's animation counters: lifting the held item (5 ticks), dancing, spinning (15 of every 55 ticks of a dance)
  holdTicks = 0; holdTicksO = 0; danceTicks = 0; spinTicks = 0; spinTicksO = 0;
  /** DATA_DANCING and the jukebox it dances to (neither is saved) */
  dancing = false; private jukebox: number[] | null = null;
  /** GoAndGiveItemsToTarget runs until this tick (-1: not running) */
  private giveEnd = -1;
  /** VibrationSystem.Data: the note block heard and when the vibration arrives (and its particle sets off) */
  private vibration: { x: number; y: number; z: number; leave: number; arrive: number; ticks: number } | null = null;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new FlyingMoveControl(this, 20, true);
    // Allay.createNavigation: flying, never through doors, floating, a path as long as 48 blocks
    this.nav.setFlying(); this.nav.canOpenDoors = false; this.nav.canFloat = true; this.nav.setRequiredPathLength(48);
  }
  /** the one stack it keeps besides what is in its hand (SimpleContainer of one slot) */
  get inv(): ItemStack | null { return (this.data.inv as ItemStack | undefined) ?? null; }
  set inv(s: ItemStack | null) { this.data.inv = s && s.count > 0 ? s : undefined; }
  get handStack(): ItemStack | null { return this.hand ? (this.data.handStack as ItemStack | undefined) ?? { id: this.hand, count: 1 } : null; }
  setHand(s: ItemStack | null) { this.hand = s ? s.id : null; this.data.handStack = s ?? undefined; this.data.handEnch = s?.ench ? { ...s.ench } : undefined; }
  /** DATA_CAN_DUPLICATE: no duplication cooldown left */
  get canDuplicate(): boolean { return !((this.data.dupCooldown ?? 0) > 0); }
  /** Allay.removeWhenFarAway */
  despawns(): boolean { return false; }
  /** Allay.travel: Mob.travelFlying with its own speed through the air (the water's and lava's in them), no gravity */
  protected travel() {
    if (this.vehicle) { super.travel(); return; }
    const sp = this.inWater || this.inLava ? f(0.02) : this.speed, k = this.inLava ? 0.5 : this.inWater ? f(0.8) : f(0.91);
    this.moveRelative(sp, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= k; this.vy *= k; this.vz *= k;
  }
  /** Allay.hurtServer: the player it likes cannot hurt it */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (src?.by?.isPlayer && this.data.liked) return false;
    return super.hurt(type, amount, src);
  }

  // ---------------- what it wants (Allay.wantsToPickUp and the InventoryCarrier)
  private same(a: ItemStack, b: ItemStack): boolean { return this.world.sameStack ? this.world.sameStack(a, b) : a.id === b.id && a.potion === b.potion && !a.ench && !b.ench; }
  private maxStack(id: string): number { return this.world.itemData.get(id, 'max_stack_size') ?? 64; }
  /** SimpleContainer.canAddItem */
  private canAdd(s: ItemStack): boolean { const c = this.inv; return !c || (this.same(c, s) && c.count < this.maxStack(c.id)); }
  /** Allay.wantsToPickUp: the same kind of item as in its hand (the same potion too), when it has room and mobs may take things */
  wantsToPickUp(s: ItemStack): boolean {
    const h = this.handStack;
    return !!h && this.world.mobGriefing() && this.canAdd(s) && h.id === s.id && h.potion === s.potion;
  }
  /** Allay.canPickUpLoot: with something in hand, and not just after it gave something away */
  get canPickUp(): boolean { return !this.mem.has('item_pickup_cooldown_ticks') && !!this.hand; }

  // ---------------- the brain (AllayAi)
  protected sense() {
    const M = this.mem, w = this.world;
    // HurtBySensor
    M.set('hurt_by', this.recentDamage() ?? undefined);
    // NearestItemSensor: the nearest item within 32 blocks that it wants and can see
    let item: GroundItem | undefined, bd = Infinity;
    for (const it of w.villagers?.items([this.x - 32, this.y - 16, this.z - 32, this.x + 32, this.y + 16, this.z + 32], true) ?? []) {
      if (it.stack.count <= 0 || !this.wantsToPickUp(it.stack)) continue;
      const d = this.distSq(it.x, it.y, it.z); if (d < bd && d < 1024 && this.canSee(it.x, it.y + ITEM_EYE, it.z)) { bd = d; item = it; }
    }
    M.set('nearest_visible_wanted_item', item);
  }
  /**
   * AllayAi.getItemDepositPosition: above the note block it heard last while it still remembers it (and it is still a note
   * block), else the player it likes when that one plays in survival or creative within 64 blocks
   */
  private depositTarget(): Tracker | null {
    const d = this.data, w = this.world;
    if (d.noteblock) {
      const [x, y, z] = d.noteblock as number[];
      const near = Math.max(Math.abs(x - Math.floor(this.x)), Math.abs(y - Math.floor(this.y)), Math.abs(z - Math.floor(this.z))) < 1024;
      if (near && w.blocks.name(w.getState(x, y, z)) === 'note_block' && (d.noteUntil ?? 0) > w.gameTime()) return trackBlock(x, y + 1, z);
      d.noteblock = undefined;
    }
    const p = w.player;
    if (d.liked && p.alive && !p.spectator && !p.adventure && this.distSq(p.x, p.y, p.z) < 64 * 64) return trackEntity(p, true);
    return null;
  }
  protected think() {
    const M = this.mem, now = this.world.gameTime();
    // ---- core: Swim, AnimalPanic (the countdowns are the memories' own)
    this.swimUp(0.8);
    this.animalPanic(now, 2.5);
    // ---- idle
    // GoToWantedItem: off after what it wants, unless it gave something away a moment ago
    let item = M.get<GroundItem>('nearest_visible_wanted_item'); if (item?.gone) { M.erase('nearest_visible_wanted_item'); item = undefined; }
    if (item && this.canPickUp && this.distSq(item.x, item.y, item.z) < 32 * 32 && blockWithin(Math.floor(item.x), Math.floor(item.z))) { this.setWalk(trackEntity(item, false), f(1.75), 0); this.setLook(trackEntity(item, true)); }
    // GoAndGiveItemsToTarget (twenty ticks at a time): to the deposit target, and within three blocks of it the items go out
    // one a tick (and for three seconds after the last nothing is picked up)
    const target = this.inv ? this.depositTarget() : null;
    if (this.giveEnd < 0 && target) { this.giveEnd = now + 20; this.walkAndLook(target, f(2.25), 3); }
    if (this.giveEnd >= 0) {
      if (now > this.giveEnd || !target) this.giveEnd = -1;
      else {
        const p = trackerPos(target);
        if (Math.hypot(p[0] - this.x, p[1] - this.eyeY, p[2] - this.z) < 3) {
          const thrown = this.throwOne(p); M.set('item_pickup_cooldown_ticks', 60, 60);
          // GoAndGiveItemsToTarget.triggerDropItemOnBlock: to a note block, for the player who gave it the item
          const nb = this.data.noteblock as number[] | undefined, adv = this.world.adv;
          if (thrown && nb && this.data.liked && adv && !target.e) adv.usedOnLocation('allay_drop_item_on_block', nb[0], nb[1], nb[2], thrown);
        }
      }
    }
    // StayCloseToTarget: back within sixteen blocks of whom it serves, unless it is after something
    const keep = this.depositTarget();
    if (keep && !M.has('nearest_visible_wanted_item')) {
      const p = trackerPos(keep);
      if (!((this.x - p[0]) ** 2 + (this.y - p[1]) ** 2 + (this.z - p[2]) ** 2 < 256)) { this.setLook(keep); this.setWalk(keep, f(2.25), 4); }
    }
    this.lookSometimes(30, 60, 6);
    this.runOne('idle', [[2, () => this.flyStroll(1)], [2, () => this.walkToLook(1, 3)], [1, [30, 60]]]);
  }
  /** AllayAi.throwItem: one item from its store tossed towards a block over the target, with a chime now and then */
  private throwOne(at: number[]): ItemStack | null {
    const s = this.inv, w = this.world; if (!s) return null;
    const one: ItemStack = { ...s, count: 1 }; s.count--; this.inv = s;
    // BehaviorUtils.throwItem: from a little under the eyes, along the line from its feet, at 0.2 sideways and 0.3 up
    let dx = at[0] - this.x, dy = at[1] + 1 - this.y, dz = at[2] - this.z; const l = Math.hypot(dx, dy, dz) || 1;
    dx = (dx / l) * f(0.2); dy = (dy / l) * f(0.3); dz = (dz / l) * f(0.2);
    w.villagers?.throwItem(this.x, this.eyeY - f(0.2), this.z, one, dx, dy, dz, undefined, this);
    if (w.gameTime() % 7 === 0 && this.rnd.double() < 0.9) w.sound('entity.allay.item_thrown', this.x, this.y, this.z, 1, THROW_PITCHES[this.rnd.int(THROW_PITCHES.length)]);
    return one;
  }

  // ---------------- every tick
  protected aiStep() {
    super.aiStep();
    const w = this.world;
    // Mob.aiStep with canPickUpLoot: what lies within a block of it that it wants (InventoryCarrier.pickUpItem)
    if (this.alive && this.canPickUp && w.mobGriefing()) {
      const b = this.box();
      for (const it of w.villagers?.items([b[0] - 1, b[1] - 1, b[2] - 1, b[3] + 1, b[4] + 1, b[5] + 1]) ?? []) {
        if (it.gone || it.stack.count <= 0 || !this.wantsToPickUp(it.stack)) continue;
        const c = this.inv, n = c ? Math.min(it.stack.count, this.maxStack(c.id) - c.count) : it.stack.count;
        if (n <= 0) continue;
        this.inv = c ? { ...c, count: c.count + n } : { ...it.stack, count: n };
        it.take(n, this);
      }
    }
    // Allay.aiStep: a heart back every half second; a dance ends (once a second it looks) when the jukebox is gone or far
    if (this.alive && this.tickCount % 10 === 0) this.health = Math.min(this.health + 1, this.maxHealth);
    if (this.dancing && this.tickCount % 20 === 0 && this.shouldStopDancing()) { this.dancing = false; this.jukebox = null; }
    if ((this.data.dupCooldown ?? 0) > 0) this.data.dupCooldown--;
  }
  private shouldStopDancing(): boolean {
    const j = this.jukebox; if (!j) return true;
    const dx = j[0] + 0.5 - this.x, dy = j[1] + 0.5 - this.y, dz = j[2] + 0.5 - this.z;
    return !(dx * dx + dy * dy + dz * dz < 100) || this.world.blocks.name(this.world.getState(j[0], j[1], j[2])) !== 'jukebox';
  }
  tick() {
    super.tick();
    if (this.removed) return;
    // (the client's counters)
    this.holdTicksO = this.holdTicks; this.holdTicks = Math.min(Math.max(this.holdTicks + (this.hand ? 1 : -1), 0), 5);
    if (this.dancing) {
      this.danceTicks++; this.spinTicksO = this.spinTicks;
      this.spinTicks = Math.min(Math.max(this.spinTicks + (this.spinning ? 1 : -1), 0), 15);
    } else { this.danceTicks = 0; this.spinTicks = 0; this.spinTicksO = 0; }
    // VibrationSystem.Ticker: the vibration of a note block sets off a tick after it played and arrives a block a tick later
    const v = this.vibration, now = this.world.gameTime();
    if (v) {
      if (now === v.leave) this.world.vibration?.(v.x + 0.5, v.y + 0.5, v.z + 0.5, () => (this.alive && !this.removed ? [this.x, this.y + this.eyeHeight, this.z] : null), v.ticks);
      if (now >= v.arrive) { this.vibration = null; this.hearNoteblock(v.x, v.y, v.z); }
    }
    // Allay.tick: a panicking allay stops dancing
    if (this.isPanicking()) this.dancing = false;
  }
  /** Allay.isSpinning: the first fifteen ticks of every 55 of a dance */
  get spinning(): boolean { return this.danceTicks % 55 < 15; }
  /** Allay.setDancing: not while it panics */
  private setDancing(on: boolean) { if (!on || !this.isPanicking()) this.dancing = on; }

  // ---------------- what it hears (its game event listeners)
  /**
   * Allay.JukeboxListener (within ten blocks): a song starts, it dances; it stops, the dance ends. VibrationSystem (within
   * sixteen blocks, not through wool): a note block played makes it like that note block (the one it likes already, only)
   */
  onGameEvent(event: string, x: number, y: number, z: number) {
    const w = this.world, ex = Math.floor(this.x), ey = Math.floor(this.y + this.eyeHeight), ez = Math.floor(this.z);
    const dist2 = (ex - x) ** 2 + (ey - y) ** 2 + (ez - z) ** 2;
    if (event === 'jukebox_play' || event === 'jukebox_stop_play') {
      if (dist2 > 100) return;
      // Allay.setJukeboxPlaying
      if (event === 'jukebox_play') { if (!this.dancing) { this.jukebox = [x, y, z]; this.setDancing(true); } }
      else if (!this.jukebox || (this.jukebox[0] === x && this.jukebox[1] === y && this.jukebox[2] === z)) { this.jukebox = null; this.setDancing(false); }
      return;
    }
    if (event !== 'note_block_play' || dist2 > 256 || this.vibration) return;
    // VibrationUser.canReceiveVibration: only the note block it likes, while it likes one
    const nb = this.data.noteblock as number[] | undefined;
    if (nb && !(nb[0] === x && nb[1] === y && nb[2] === z)) return;
    const sx = x + 0.5, sy = y + 0.5, sz = z + 0.5, dx = this.x, dy = this.y + this.eyeHeight, dz = this.z;
    if (w.vibrationOccluded?.(sx, sy, sz, dx, dy, dz)) return;
    const ticks = Math.floor(Math.hypot(sx - dx, sy - dy, sz - dz)), now = w.gameTime();
    this.vibration = { x, y, z, leave: now + 1, arrive: now + Math.max(ticks, 1), ticks };
  }
  /** AllayAi.hearNoteblock: a note block it likes (it hears no other till then) for the next thirty seconds */
  private hearNoteblock(x: number, y: number, z: number) {
    const d = this.data, nb = d.noteblock as number[] | undefined, until = this.world.gameTime() + 600;
    if (!nb) { d.noteblock = [x, y, z]; d.noteUntil = until; }
    else if (nb[0] === x && nb[1] === y && nb[2] === z) d.noteUntil = until;
  }

  // ---------------- what the player does with it (Allay.mobInteract)
  /**
   * An amethyst shard (duplicates_allays) given to a dancing allay that may duplicate makes another; an item given to an empty
   * hand makes it fetch more of it for that player; an empty hand takes back what it holds (and its store spills out, and it
   * likes nobody any more). `give` puts an item into the player's inventory. 'consume': one of the held item is used up.
   */
  interactWith(held: ItemStack | null, mainHand: boolean, give: (s: ItemStack) => void): 'consume' | 'done' | null {
    const w = this.world;
    if (this.dancing && held && w.inTag(held.id, 'duplicates_allays') && this.canDuplicate) {
      this.duplicate();
      for (let i = 0; i < 3; i++) w.particle('heart', this.x + (this.rnd.double() * 2 - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (this.rnd.double() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
      w.sound('block.amethyst_block.chime', this.x, this.y, this.z, 2, 1);
      return 'consume';
    }
    if (!this.hand && held) {
      this.setHand({ ...held, count: 1 });
      w.sound('entity.allay.item_given', this.x, this.y, this.z, 2, 1);
      this.data.liked = true;
      return 'consume';
    }
    if (this.hand && mainHand && !held) {
      const h = this.handStack!; this.setHand(null);
      w.sound('entity.allay.item_taken', this.x, this.y, this.z, 2, 1);
      this.swingTime = 0;
      // BehaviorUtils.throwItem towards its own feet: it drops, still
      const s = this.inv; this.inv = null;
      if (s) w.villagers?.throwItem(this.x, this.eyeY - f(0.3), this.z, s, 0, 0, 0);
      this.data.liked = undefined;
      give(h);
      return 'done';
    }
    return null;
  }
  /** Allay.duplicateAllay: another, kept for good, and both wait five minutes */
  private duplicate() {
    const n = this.world.spawn('allay', this.x, this.y, this.z, false, 'event');
    if (!n) return;
    n.data.persistent = true; n.data.dupCooldown = 6000; this.data.dupCooldown = 6000;
  }
  /** Allay.dropEquipment: its store and what it holds drop when it dies */
  protected die() {
    super.die();
    const w = this.world, s = this.inv; this.inv = null;
    if (s) w.spawnItem(this.x, this.y, this.z, s);
    const h = this.handStack;
    if (h && !(w.vanishes ? w.vanishes(h) : h.ench?.vanishing_curse)) { w.spawnItem(this.x, this.y, this.z, h); this.setHand(null); }
  }
}

export function allay(): MobDef {
  return {
    type: 'allay', width: 0.35, height: 0.6, eye: 0.36, babyWidth: 0.35, babyHeight: 0.6, babyEye: 0.36,
    maxHealth: 20, speed: f(0.1), flyingSpeed: f(0.1), attackDamage: 2, shadow: 0.4, soundVolume: 0.4, fallImmune: true, fullBright: true,
    ageable: false, fixedAge: true, category: 'creature', food: '',
    // Allay.getAmbientSound: whether it holds something; no steps
    sounds: { hurt: 'entity.allay.hurt', death: 'entity.allay.death', step: '' },
    sound: (m, kind) => (kind === 'ambient' ? (m.hand ? 'entity.allay.ambient_with_item' : 'entity.allay.ambient_without_item') : `entity.allay.${kind}`),
    create: (w, d) => new Allay(w, d),
    // (Allay.isFlapping: whenever it is off the ground)
    flaps: (m) => !m.onGround,
    goals: () => {},
  };
}
export type { Target };
