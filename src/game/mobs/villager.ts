// Villagers (Villager, AbstractVillager): their type from the biome, a profession from the workstation they claim, trades that
// grow with their level, a bed to sleep in and a bell to meet at, the day as the villager_schedule timeline divides it, an
// inventory of food and seeds (farmers harvest and replant, everyone shares food), children when two of them have food
// enough and a bed is free, panic when monsters come near, and the player's reputation among them (gossip).
// The game drives them with its Brain; here the activities are goals and the core behaviours run every tick.
import { Mob, MobDef, MobWorld, HurtSource } from './entity';
import type { Taker } from '../../engine/pickups';
import { blockWithin } from '../worldborder';
import { Goal, MOVE, LOOK, JUMP, FloatGoal, LookAtPlayerGoal, RandomLookAroundGoal, landRandomPos, defaultPosAway, defaultRandomPosTowards } from './goals';
import type { Offer, Trading } from '../trading';
import type { Pois, Poi } from '../poi';
import type { ItemStack } from '../items';
import { JOB_SITES, isVillagePoi } from '../poi';
import { villagerType } from './monsters';

/** VillagerHostilesSensor: how close each kind may come before a villager panics */
export const HOSTILE_DIST: Record<string, number> = { drowned: 8, evoker: 12, frostbite: 8, husk: 8, illusioner: 12, pillager: 15, ravager: 12, vex: 8, vindicator: 10, zoglin: 10, zombie: 8, zombie_villager: 8 };
/** VillagerData: the experience each level ends at */
export const LEVEL_XP = [0, 10, 70, 150, 250];
export const villagerTypeOf = (biome: string) => villagerType(biome.replace(/^minecraft:/, ''));
/** GossipType: weight, most, loss a day, loss when passed on */
const GOSSIP: Record<string, [number, number, number, number]> = {
  major_negative: [-5, 100, 10, 10], minor_negative: [-1, 200, 20, 20], minor_positive: [1, 25, 1, 5], major_positive: [5, 20, 0, 20], trading: [1, 25, 2, 20],
};
/** VillagerProfession.requestedItems: what a farmer takes besides food and seeds */
const REQUESTED: Record<string, string[]> = { farmer: ['wheat', 'wheat_seeds', 'beetroot_seeds', 'bone_meal'] };
/** WorkAtComposter: the seeds a farmer composts, keeping ten of each */
const COMPOSTABLE = ['wheat_seeds', 'beetroot_seeds'];
/** what each kind of seed grows into */
const SEED_CROPS: Record<string, string> = { wheat_seeds: 'wheat', potato: 'potatoes', carrot: 'carrots', beetroot_seeds: 'beetroots', torchflower_seeds: 'torchflower_crop', pitcher_pod: 'pitcher_crop' };

/** an item lying in the world, as a villager may take it */
export interface GroundItem { stack: ItemStack; readonly x: number; readonly y: number; readonly z: number; /** LivingEntity.take: `by` takes n of it (the stack flies to them) */ take(n: number, by: Taker): void; /** picked up or gone */ readonly gone?: boolean; /** it may not be picked up yet */ delayed?: boolean; /** the player threw it */ readonly thrown?: boolean }
/** what villagers need from the game */
export interface VillagerHooks {
  pois: Pois; trading: Trading;
  /** the time of day (0 to 24000) for the schedule, and the day count for restocking */
  dayTime(): number; day(): number;
  /** the player has the hero of the village effect at this amplifier (-1: not) */
  hero(): number;
  /** the bed at a position was taken or left */
  setBedOccupied(x: number, y: number, z: number, occupied: boolean): void;
  /** the trading screen is open with this villager */
  tradingWith(v: Mob): boolean;
  /** DoorBlock.setOpen */
  setDoorOpen(x: number, y: number, z: number, open: boolean): void;
  /** BedBlock.findStandUpPosition */
  standUp(x: number, y: number, z: number, facing: string, yaw: number): number[] | null;
  /** the items lying in a box that may be picked up (`all`: those that may not be picked up yet too) */
  items(box: number[], all?: boolean): GroundItem[];
  /** BehaviorUtils.throwItem: a stack thrown from a point with a speed */
  throwItem(x: number, y: number, z: number, stack: ItemStack, vx: number, vy: number, vz: number, pickupDelay?: number, owner?: Mob): void;
  /** ComposterBlock: one item in (the new state), the bone meal out, the effects of a fill */
  compost(x: number, y: number, z: number, state: number, id: string, by: Mob): number;
  extractCompost(x: number, y: number, z: number, state: number, by: Mob): number;
  compostEffects(x: number, y: number, z: number, success: boolean): void;
}
type Activity = 'idle' | 'work' | 'meet' | 'rest' | 'play' | 'raid' | 'pre_raid' | 'hide';
/** the activities a villager's schedule can give it */
const ACTIVITIES = new Set(['idle', 'work', 'meet', 'rest', 'play']);
type P3 = [number, number, number];
type Retry = { prev: number; next: number; delay: number };
const near = (m: Mob, p: P3, d: number) => (p[0] + 0.5 - m.x) ** 2 + (p[1] + 0.5 - m.y) ** 2 + (p[2] + 0.5 - m.z) ** 2 < d * d;
const manhattan = (m: Mob, p: P3) => Math.abs(p[0] - Math.floor(m.x)) + Math.abs(p[1] - Math.floor(m.y)) + Math.abs(p[2] - Math.floor(m.z));
const pkey = (p: { x: number; y: number; z: number }) => p.x + ',' + p.y + ',' + p.z;

export class Villager extends Mob {
  /** while a player trades with it */
  trading = false;
  /** Villager.unhappyCounter: the head shake when there is nothing to trade */
  unhappy = 0;
  /** a partner holding still for a villager that courts it (VillagerMakeLove locks both gazes) */
  heldBy: Villager | null = null; heldUntil = 0;
  private claimsRestored = false;
  /** AcquirePoi: the next attempt and the positions that recently failed, for each memory */
  private acq: Record<string, { next: number; retry: Map<string, Retry> }> = {};
  private doorNode: object | null = null; private doorCooldown = 0;
  /** SecondaryPoiSensor: the farmland about a farmer, looked for every two seconds */
  farmland: P3[] = []; private farmlandScan = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.nav.canOpenDoors = true; this.nav.canFloat = true; this.nav.setRequiredPathLength(48); }
  get hooks(): VillagerHooks | null { return this.world.villagers ?? null; }
  get vtype(): string { return this.data.vtype ?? 'plains'; }
  get profession(): string { return this.data.prof ?? 'none'; }
  get level(): number { return this.data.vlevel ?? 1; }
  get xp(): number { return this.data.xp ?? 0; }
  get offers(): Offer[] { if (!this.data.offers) { this.data.offers = []; this.updateTrades(); } return this.data.offers; }
  get sleeping(): boolean { return !!this.data.bed; }
  get inv(): (ItemStack | null)[] { return (this.data.inv ??= new Array(8).fill(null)); }
  get food(): number { return this.data.food ?? 0; }
  /** the activity of the schedule at this time of day, as the brain allows it: work needs a job site, meeting a meeting point */
  activity(): Activity {
    // the activities a raid brings (SetRaidStatus) and the one a bell brings (ReactToBell: off to hide)
    if (this.data.raidAct) return this.data.raidAct as Activity;
    if (this.data.heardBell !== undefined) return 'hide';
    // (Brain.updateActivityFromSchedule: gameplay/villager_activity, or baby_villager_activity, where it stands: the
    // villager_schedule timeline by the overworld's clock)
    const fromEnv = this.world.envAt?.(this.baby ? 'gameplay/baby_villager_activity' : 'gameplay/villager_activity', this.x, this.y, this.z);
    const t = this.hooks ? ((this.hooks.dayTime() % 24000) + 24000) % 24000 : 6000;
    if (typeof fromEnv === 'string' && ACTIVITIES.has(fromEnv.replace(/^minecraft:/, ''))) {
      const a = fromEnv.replace(/^minecraft:/, '') as Activity;
      if (this.baby) return a;
      if (a === 'work' && !this.data.job) return 'idle';
      if (a === 'meet' && !this.data.meet) return 'idle';
      return a;
    }
    if (this.baby) return t < 10 ? 'rest' : t < 3000 ? 'idle' : t < 6000 ? 'play' : t < 10000 ? 'idle' : t < 12000 ? 'play' : 'rest';
    const a: Activity = t < 10 ? 'rest' : t < 2000 ? 'idle' : t < 9000 ? 'work' : t < 11000 ? 'meet' : t < 12000 ? 'idle' : 'rest';
    if (a === 'work' && !this.data.job) return 'idle';
    if (a === 'meet' && !this.data.meet) return 'idle';
    return a;
  }
  /** Villager.finalizeSpawn: the type of the biome it stands in */
  finalizeType(biome: string) { if (!this.data.vtype) this.data.vtype = villagerTypeOf(biome); }
  setProfession(p: string) {
    if (p !== this.profession) this.data.offers = undefined;
    this.data.prof = p;
  }
  /** LivingEntity.addParticlesAroundSelf (the entity events of hearts, anger and delight) */
  particles(kind: string) {
    const g = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    for (let i = 0; i < 5; i++) this.world.particle(kind, this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 1, this.z + (Math.random() * 2 - 1) * this.width, g() * 0.02, g() * 0.02, g() * 0.02);
  }

  // ---------------- trades
  /** Villager.updateTrades: the trade set of the profession at its level */
  updateTrades() {
    const h = this.hooks; if (!h || this.profession === 'none' || this.profession === 'nitwit') return;
    const r = { nextInt: (n: number) => Math.floor(Math.random() * n), nextFloat: () => Math.fround(Math.random()) };
    h.trading.origin = [this.x, this.y, this.z];
    h.trading.addFromSet(this.data.offers ?? (this.data.offers = []), `${this.profession}/level_${this.level}`, this.vtype, r);
    if (this.trading) this.updateSpecialPrices();
  }
  /** Villager.rewardTradeXp and AbstractVillager.notifyTrade: the level goes up two seconds after the trading ends */
  notifyTrade(o: Offer) {
    o.uses++;
    this.ambientSoundTime = -(this.def.ambientInterval ?? 80);
    let pop = 3 + this.rnd.int(4);
    this.data.xp = this.xp + o.xp;
    this.data.traded = true;
    if (this.level >= 1 && this.level < 5 && this.xp >= LEVEL_XP[this.level]) { this.data.mt = 40; this.data.lvlUp = true; pop += 5; }
    this.world.giveXp(pop, this.x, this.y + 0.5, this.z, true);
  }
  /** AbstractVillager.notifyTradeUpdated: yes or no to what lies in the payment slots, not too often */
  notifyTradeUpdated(yes: boolean) {
    const iv = this.def.ambientInterval ?? 80;
    if (this.ambientSoundTime > -iv + 20) { this.ambientSoundTime = -iv; this.playSound(yes ? 'entity.villager.yes' : 'entity.villager.no'); }
  }
  readonly showProgressBar = true;
  /** Villager.canRestock */
  readonly canRestock = true;
  tradeSound(): string { return 'entity.villager.yes'; }
  /** Villager.startTrading */
  startTrading() { this.updateSpecialPrices(); this.trading = true; this.nav.stop(); }
  /** Villager.stopTrading: the special prices are gone */
  stopTrading() { this.trading = false; for (const o of this.data.offers ?? []) o.special = 0; }
  /** Villager.updateSpecialPrices: reputation and the hero of the village effect lower the prices */
  updateSpecialPrices() {
    const rep = this.reputation(), hero = this.hooks?.hero() ?? -1, heroMod = hero < 0 ? 0 : Math.fround(0.3) + Math.fround(0.0625) * hero;
    for (const o of this.offers) {
      o.special = 0;
      if (rep !== 0) o.special += -Math.floor(rep * o.mult);
      if (heroMod > 0) o.special += -Math.max(Math.floor(heroMod * o.a.count), 1);
    }
  }
  // ---------------- restocking (Villager.restock, shouldRestock, catchUpDemand)
  restock() {
    for (const o of this.offers) { o.demand = o.demand + o.uses - (o.maxUses - o.uses); o.uses = 0; }
    if (this.trading) this.updateSpecialPrices();
    this.data.lastRestock = this.world.gameTime(); this.data.restocks = (this.data.restocks ?? 0) + 1;
  }
  shouldRestock(): boolean {
    const now = this.world.gameTime(), last = this.data.lastRestock ?? 0, day = this.hooks?.day() ?? 0;
    let newDay = now > last + 12000;
    newDay ||= (this.data.checkDay ?? 0) > 0 && day > this.data.checkDay;
    this.data.checkDay = day;
    if (newDay) {
      this.data.lastRestock = now;
      // resetNumberOfRestocks and catchUpDemand
      const missed = 2 - (this.data.restocks ?? 0);
      if (missed > 0) for (const o of this.offers) o.uses = 0;
      for (let i = 0; i < missed; i++) for (const o of this.offers) o.demand = o.demand + o.uses - (o.maxUses - o.uses);
      this.data.restocks = 0;
    }
    const allowed = (this.data.restocks ?? 0) === 0 || ((this.data.restocks ?? 0) < 2 && now > (this.data.lastRestock ?? 0) + 2400);
    return allowed && this.offers.some((o) => o.uses > 0);
  }
  // ---------------- gossip (GossipContainer, for the one player)
  gossip(type: string, amount: number) {
    const g = (this.data.gossip ??= {}), max = GOSSIP[type][1], old = g[type] ?? 0, sum = old + amount;
    g[type] = sum > max ? Math.max(max, old) : sum;
    if (g[type] < 2) delete g[type];
    if (this.trading) this.updateSpecialPrices();
  }
  reputation(): number { let r = 0; for (const [k, v] of Object.entries(this.data.gossip ?? {})) r += (v as number) * (GOSSIP[k]?.[0] ?? 0); return r; }
  /** Villager.gossip: what another villager says about the player, at most once a minute for either of them */
  gossipWith(o: Villager) {
    const now = this.world.gameTime();
    const free = (v: Villager) => now < (v.data.lastGossip ?? -1e9) || now >= (v.data.lastGossip ?? -1e9) + 1200;
    if (!free(this) || !free(o)) return;
    // GossipContainer.transferFrom: up to ten picks weighted by how much each piece of gossip weighs
    const src = Object.entries(o.data.gossip ?? {}).filter(([k]) => GOSSIP[k]) as [string, number][];
    if (src.length) {
      const ranges: number[] = []; let end = 0;
      for (const [k, v] of src) { end += Math.abs(v * GOSSIP[k][0]); ranges.push(end - 1); }
      const picked = new Set<number>();
      if (end > 0) for (let i = 0; i < 10; i++) { const c = this.rnd.int(end); picked.add(ranges.findIndex((r) => r >= c)); }
      const g = (this.data.gossip ??= {});
      for (const i of picked) { const [k, v] = src[i], dv = v - GOSSIP[k][3]; if (dv >= 2) g[k] = Math.max(g[k] ?? 0, dv); }
      if (this.trading && picked.size) this.updateSpecialPrices();
    }
    this.data.lastGossip = now; o.data.lastGossip = now;
    this.spawnGolemIfNeeded(now, 5);
  }

  // ---------------- inventory (SimpleContainer of eight slots)
  private maxStack(id: string): number { return this.world.itemData.get(id, 'max_stack_size') ?? 64; }
  private same(a: ItemStack, b: ItemStack): boolean { return a.id === b.id && !a.ench && !b.ench && a.potion === b.potion && a.color === b.color && a.name === b.name; }
  canAdd(s: ItemStack): boolean { return this.inv.some((t) => !t || (this.same(t, s) && t.count < this.maxStack(t.id))); }
  /** SimpleContainer.addItem: onto stacks of the same item first, then into empty slots; what did not fit */
  addItem(s: ItemStack): number {
    let left = s.count; const inv = this.inv, max = this.maxStack(s.id);
    for (const t of inv) if (t && this.same(t, s) && left > 0) { const n = Math.min(left, max - t.count); if (n > 0) { t.count += n; left -= n; } }
    for (let i = 0; i < inv.length && left > 0; i++) if (!inv[i]) { const n = Math.min(left, max); inv[i] = { ...s, count: n }; left -= n; }
    return left;
  }
  countItem(id: string): number { let n = 0; for (const t of this.inv) if (t && t.id === id) n += t.count; return n; }
  /** SimpleContainer.removeItemType */
  removeItem(id: string, n: number) { const inv = this.inv; for (let i = 0; i < inv.length && n > 0; i++) { const t = inv[i]; if (t && t.id === id) { const k = Math.min(n, t.count); t.count -= k; n -= k; if (t.count <= 0) inv[i] = null; } } }
  nutrition(id: string): number { return this.world.itemData.get(id, 'villager_food')?.nutrition ?? 0; }
  /** Villager.countFoodPointsInInventory */
  foodPoints(): number { let n = 0; for (const t of this.inv) if (t) n += t.count * this.nutrition(t.id); return n; }
  hasExcessFood(): boolean { return this.foodPoints() >= 24; }
  wantsMoreFood(): boolean { return this.foodPoints() < 12; }
  hasFarmSeeds(): boolean { return this.inv.some((t) => t && this.world.inTag(t.id, 'villager_plantable_seeds')); }
  /** Villager.canBreed: food enough, awake and grown (and not resting from the last child) */
  canBreed(): boolean { return this.food + this.foodPoints() >= 12 && !this.sleeping && this.age === 0; }
  /** Villager.eatAndDigestFood: eat until full, then twelve points are gone */
  eatAndDigestFood() {
    if (this.food < 12) {
      const inv = this.inv;
      for (let i = 0; i < inv.length && this.food < 12; i++) {
        const t = inv[i], n = t ? this.nutrition(t.id) : 0; if (!t || !n) continue;
        while (t.count > 0 && this.food < 12) { this.data.food = this.food + n; t.count--; }
        if (t.count <= 0) inv[i] = null;
      }
    }
    this.data.food = this.food - 12;
  }
  /** Villager.wantsToPickUp */
  wantsToPickUp(s: ItemStack): boolean {
    return (this.world.inTag(s.id, 'villager_picks_up') || this.nutrition(s.id) > 0 || (REQUESTED[this.profession] ?? []).includes(s.id)) && this.canAdd(s);
  }
  /** Mob.aiStep: what it wants within reach (its box grown a block sideways) goes into its inventory (InventoryCarrier.pickUpItem) */
  private pickUp() {
    const h = this.hooks; if (!h || !this.alive || !this.world.mobGriefing()) return;
    const b = this.box();
    for (const it of h.items([b[0] - 1, b[1], b[2] - 1, b[3] + 1, b[4], b[5] + 1])) {
      if (it.stack.count <= 0 || !this.wantsToPickUp(it.stack)) continue;
      const left = this.addItem(it.stack);
      it.take(it.stack.count - left, this);
    }
  }
  /** TradeWithVillager.throwHalfStack: half a stack (or what is above 24) of the first matching kind, thrown to the target */
  throwHalf(match: (s: ItemStack) => boolean, to: Mob) {
    const inv = this.inv;
    for (let i = 0; i < inv.length; i++) {
      const t = inv[i]; if (!t || !match(t)) continue;
      const n = t.count > this.maxStack(t.id) / 2 ? Math.floor(t.count / 2) : t.count > 24 ? t.count - 24 : 0;
      if (n <= 0) continue;
      t.count -= n; if (t.count <= 0) inv[i] = null;
      this.throwTo({ ...t, count: n }, to.x, to.y, to.z);
      return;
    }
  }
  /** BehaviorUtils.throwItem: from the hand towards a point at 0.3 a tick */
  throwTo(s: ItemStack, tx: number, ty: number, tz: number) {
    const dx = tx - this.x, dy = ty - this.y, dz = tz - this.z, d = Math.hypot(dx, dy, dz) || 1;
    this.hooks?.throwItem(this.x, this.eyeY - 0.3, this.z, s, (dx / d) * 0.3, (dy / d) * 0.3, (dz / d) * 0.3);
  }

  // ---------------- GiveGiftToHero
  /** the wait before the next gift of each package that throws them (work, meet, idle: each has its own; not saved) */
  private giftWait: Record<string, number> = {};
  private giftRun: { pkg: string; start: number; end: number; given: boolean; repath: number } | null = null;
  /**
   * GiveGiftToHero (priority 3 in the work, meet and idle packages): while a player with the hero of the village effect is the
   * nearest it sees (within 16 blocks, not a spectator), each package's wait (first thirty seconds, then 30 to 330) runs down;
   * then it walks to within five blocks of the hero, turns to them for a second and throws a gift from the loot table of its
   * profession (unemployed and nitwits theirs, the young theirs), giving up after five seconds. True while it does.
   */
  giftTick(pkg: string): boolean {
    const p = this.world.player, h = this.hooks; if (!h) return false;
    const hero = () => p.alive && !p.spectator && h.hero() >= 0 && this.distSq(p.x, p.y, p.z) < 256 && this.canSee(p.x, p.eyeY, p.z);
    const now = this.world.gameTime(), run = this.giftRun;
    if (run && run.pkg !== pkg) this.giftRun = null;
    if (this.giftRun) {
      if (now > run!.end || !hero() || run!.given) { this.giftWait[pkg] = 600 + this.rnd.int(6001); this.giftRun = null; this.nav.stop(); return false; }
      this.lookCtl.setLookAt(p.x, p.eyeY, p.z);
      // (BlockPos.closerThan between the blocks they stand in)
      const bx = Math.floor(this.x) - Math.floor(p.x), by = Math.floor(this.y) - Math.floor(p.y), bz = Math.floor(this.z) - Math.floor(p.z);
      if (bx * bx + by * by + bz * bz < 25) {
        if (now - run!.start > 20) {
          const prof = this.profession, table = this.baby ? 'baby_gift' : prof === 'none' || prof === 'nitwit' ? 'unemployed_gift' : prof + '_gift';
          for (const s of this.world.loot('gameplay/hero_of_the_village/' + table, this)) this.throwTo(s, p.x, p.y, p.z);
          run!.given = true;
        }
      // (setWalkAndLookTargetMemories at 0.5 with five blocks to spare: MoveToTargetSink walks while the blocks are more than five
      // apart, counted along the axes, so a villager five blocks straight off neither walks nor throws)
      } else if (Math.abs(bx) + Math.abs(by) + Math.abs(bz) <= 5) this.nav.stop();
      else if (--run!.repath <= 0 || this.nav.isDone()) { run!.repath = 10; this.nav.moveTo(p.x, p.y, p.z, 0.5); }
      return true;
    }
    if (!hero()) return false;
    const wait = this.giftWait[pkg] ?? 600;
    if (wait > 0) { this.giftWait[pkg] = wait - 1; return false; }
    this.giftRun = { pkg, start: now, end: now + 100, given: false, repath: 0 };
    this.lookCtl.setLookAt(p.x, p.eyeY, p.z);
    return true;
  }

  // ---------------- living
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined {
    if (kind === 'ambient') return this.sleeping ? undefined : this.trading ? 'entity.villager.trade' : 'entity.villager.ambient';
    return `entity.villager.${kind}`;
  }
  /** Villager.setUnhappy: no from the villager and a shake of the head */
  setUnhappy() { this.unhappy = 40; this.playSound('entity.villager.no'); }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src);
    if (r) {
      this.stopSleeping();
      // Villager.setLastHurtByMob: the player who hurt it is talked about, and it shows its anger
      if (src?.by?.isPlayer) { this.gossip('minor_negative', 25); if (this.alive) this.particles('angry_villager'); }
    }
    return r;
  }
  protected die() {
    this.stopSleeping(); this.stopTrading();
    // tellWitnessesThatIWasMurdered: the villagers that saw the player kill it talk about it
    if (this.killedByPlayer) for (const o of this.world.mobs) if (o !== this && o instanceof Villager && o.alive && o.distSq(this.x, this.y, this.z) < 16 * 16 && o.canSee(this.x, this.eyeY, this.z)) o.gossip('major_negative', 25);
    this.releaseAllPois();
    // Zombie.killedEntity: the villagers a zombie kills rise again as zombie villagers, with all they were: half of them on
    // Normal, all on Hard, none on Easy
    const k = this.killer, diff = this.world.difficultyId();
    if (k && !k.isPlayer && ((k as Mob).def.type === 'zombie' || (k as Mob).def.family === 'zombie') && diff >= 2 && (diff === 3 || this.rnd.int(2) === 0)) {
      const z = this.world.convert(this, 'zombie_villager', 'entity.zombie.infect');
      if (z) { copyVillagerData(this, z); z.health = z.def.maxHealth; return; }
    }
    // what it carried falls (InventoryCarrier: dropped with the equipment); the wares it showed do not
    this.hand = null;
    for (const t of this.inv) if (t) this.world.spawnItem(this.x, this.y, this.z, t);
    this.data.inv = undefined;
    super.die();
  }
  /** Villager.releaseAllPois */
  releaseAllPois() {
    const h = this.hooks; if (h) for (const k of ['home', 'job', 'meet', 'potential']) { const p = this.data[k] as P3 | undefined; if (p) h.pois.release(p[0], p[1], p[2], this.id); }
  }
  /** GolemSensor: an iron golem within sixteen blocks is remembered for half a minute */
  private golemSeen = -1e9; private golemScan = 0;
  /** Villager.wantsToSpawnGolem: slept within the last day, and no golem seen lately */
  wantsGolem(now: number): boolean { return this.data.lastSlept !== undefined && now - this.data.lastSlept < 24000 && now >= this.golemSeen; }
  /**
   * Villager.spawnGolemIfNeeded: when enough of the villagers within ten blocks want a golem, one is summoned somewhere within
   * eight blocks (SpawnUtil.trySpawnMob, LEGACY_IRON_GOLEM) and they all know of it
   */
  spawnGolemIfNeeded(now: number, need: number) {
    if (!this.wantsGolem(now)) return;
    const w = this.world, near = w.mobs.filter((o) => o instanceof Villager && o.alive && Math.abs(o.x - this.x) <= 10.3 && Math.abs(o.y - this.y) <= 10 + this.height && Math.abs(o.z - this.z) <= 10.3) as Villager[];
    if (near.filter((v) => v.wantsGolem(now)).slice(0, 5).length < need) return;
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z), b = w.blocks, info = w.info;
    const bad = (n: string) => n === 'cobweb' || n === 'cactus' || n.endsWith('glass_pane') || n.endsWith('glass') || n.endsWith('leaves') || n === 'conduit' || n === 'ice' || n === 'tnt' || n === 'glowstone' || n === 'beacon' || n === 'sea_lantern' || n === 'frosted_ice';
    const empty = (x: number, y: number, z: number) => { const s = w.getState(x, y, z); return info.collision[s] === 0 && !(info.fluid[s] & 3); };
    for (let i = 0; i < 10; i++) {
      const x = bx + this.rnd.int(17) - 8, z = bz + this.rnd.int(17) - 8;
      // moveToPossibleSpawnPosition: down from six above to six below, onto something solid with air or liquid over it
      let y = by + 6, above = w.getState(x, y, z), found = false;
      for (let k = 6; k >= -6; k--) {
        y--; const st = w.getState(x, y, z), n = b.name(st);
        if (!bad(n) && (b.name(above) === 'air' || (info.fluid[above] & 3) !== 0) && (info.collision[st] !== 0 || n === 'powder_snow')) { y++; found = true; break; }
        above = st;
      }
      if (!found) continue;
      // IronGolem.checkSpawnObstruction: something to stand on, and three free blocks
      if (info.collision[w.getState(x, y - 1, z)] === 0 || !empty(x, y, z) || !empty(x, y + 1, z) || !empty(x, y + 2, z)) continue;
      const g = w.spawn('iron_golem', x + 0.5, y, z + 0.5, false);
      if (!g) continue;
      for (const v of near) v.golemSeen = now + 600;
      return;
    }
  }
  /** LivingEntity.startSleeping: on the bed, the bed taken */
  startSleeping(p: P3) {
    const h = this.hooks; if (!h) return;
    const w = this.world;
    this.nav.stop(); this.vx = this.vz = 0;
    this.data.bed = p; this.data.bedFacing = w.blocks.get(w.getState(p[0], p[1], p[2]), 'facing'); this.setPos(p[0] + 0.5, p[1] + 0.6875, p[2] + 0.5); h.setBedOccupied(p[0], p[1], p[2], true);
    this.data.lastSlept = this.world.gameTime();
  }
  /** LivingEntity.stopSleeping: the bed is free again, and the villager stands up beside it, facing it */
  stopSleeping() {
    const p = this.data.bed as P3 | undefined; if (!p) return;
    const w = this.world, h = this.hooks, st = w.getState(p[0], p[1], p[2]);
    this.data.bed = undefined; this.data.bedFacing = undefined;
    if (h && w.info.isA(w.blocks.name(st), 'BedBlock')) {
      h.setBedOccupied(p[0], p[1], p[2], false);
      const up = h.standUp(p[0], p[1], p[2], w.blocks.get(st, 'facing') ?? 'north', this.yRot) ?? [p[0] + 0.5, p[1] + 1.1, p[2] + 0.5];
      const dx = p[0] + 0.5 - up[0], dz = p[2] + 0.5 - up[2];
      let yaw = (Math.atan2(dz, dx) * 180) / Math.PI - 90; yaw = ((yaw % 360) + 540) % 360 - 180;
      this.setPos(up[0], up[1], up[2]); this.setRot(yaw); this.xRot = 0;
    }
    this.data.lastWoken = this.world.gameTime();
  }
  /** Villager.removeWhenFarAway: villagers stay */
  despawns(): boolean { return false; }
  tick() {
    super.tick();
    if (this.unhappy > 0) this.unhappy--;
    if (!this.alive) return;
    // a sleeper stays put; it wakes in the day (WakeUp), in water, or when the bed is gone
    if (this.sleeping) {
      const p = this.data.bed as P3, w = this.world, st = w.getState(p[0], p[1], p[2]);
      if (this.activity() !== 'rest' || this.inWater || !w.info.isA(w.blocks.name(st), 'BedBlock')) this.stopSleeping();
      else { this.x = p[0] + 0.5; this.z = p[2] + 0.5; this.y = p[1] + 0.6875; this.vx = this.vy = this.vz = 0; }
    }
    // Villager.maybeDecayGossip
    const now = this.world.gameTime();
    if (!this.data.gossipDecay) this.data.gossipDecay = now;
    else if (now >= this.data.gossipDecay + 24000) {
      const g = this.data.gossip ?? {};
      for (const k of Object.keys(g)) { g[k] -= GOSSIP[k]?.[2] ?? 0; if (g[k] < 2) delete g[k]; }
      this.data.gossipDecay = now;
    }
    // Villager.customServerAiStep: after a trade the player's reputation grows and it shows its delight
    if (this.data.traded) { this.data.traded = false; this.gossip('trading', 2); this.particles('happy_villager'); }
    // the delayed level up once the trading has ended
    if (!this.trading && (this.data.mt ?? 0) > 0 && --this.data.mt <= 0) {
      if (this.data.lvlUp) { this.data.vlevel = this.level + 1; this.updateTrades(); this.data.lvlUp = false; }
      this.effects.add({ id: 'regeneration', dur: 200, amp: 0 });
    }
    if (this.trading && (this.profession === 'none' || !this.hooks?.tradingWith(this))) this.stopTrading();
    if (this.heldBy && (now > this.heldUntil || !this.heldBy.alive)) this.heldBy = null;
  }
  protected aiStep() {
    if (this.sleeping) { this.jumping = false; this.xxa = 0; this.zza = 0; }
    super.aiStep();
    this.pickUp();
  }
  /** the core behaviours of the brain, every tick */
  /**
   * SetRaidStatus (in the core of the brain) and ResetRaidStatus (in the raid packages), each one tick in twenty: a raid
   * around brings the pre-raid activity, then the raid one once its first wave is here; it ends when the raid is gone,
   * stopped or lost. ReactToBell: a bell heard while there is no raid sends it to hide.
   */
  private raidStatus() {
    const r = this.world.raids; if (!r) return;
    const at = () => r.raidAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z));
    if (this.rnd.int(20) === 0) { const raid = at(); if (raid) this.data.raidAct = raid.groupsSpawned > 0 && !raid.betweenWaves ? 'raid' : 'pre_raid'; }
    if (this.data.raidAct && this.rnd.int(20) === 0) { const raid = at(); if (!raid || raid.stopped || raid.loss) this.data.raidAct = undefined; }
    if (this.data.heardBell !== undefined && at()) this.data.heardBell = undefined;
  }
  protected customServerAiStep() {
    this.raidStatus();
    const h = this.hooks; if (!h) return;
    // the tickets of a villager loaded from a save
    if (!this.claimsRestored) { this.claimsRestored = true; for (const k of ['home', 'job', 'meet', 'potential']) { const p = this.data[k] as P3 | undefined; if (p) h.pois.restoreClaim(p[0], p[1], p[2], this.id); } }
    const now = this.world.gameTime();
    this.validatePois(h);
    this.acquirePois(h, now);
    this.assignProfession(h);
    // ResetProfession: a novice without experience whose job site is gone is unemployed again
    if (!this.data.job && this.profession !== 'none' && this.profession !== 'nitwit' && this.xp === 0 && this.level <= 1) this.setProfession('none');
    this.doors();
    // GolemSensor (every ten seconds), and VillagerPanicTrigger: panicking villagers call a golem every five seconds
    if (--this.golemScan <= 0) { this.golemScan = 200; if (this.world.mobs.some((o) => o.def.type === 'iron_golem' && o.alive && o.distSq(this.x, this.y, this.z) < 256)) this.golemSeen = now + 600; }
    if (this.data.panic && now % 100 === 0) this.spawnGolemIfNeeded(now, 3);
    // SecondaryPoiSensor: the farmland within four blocks (two up and down), for farmers
    if (this.profession === 'farmer' && --this.farmlandScan <= 0) {
      this.farmlandScan = 40; this.farmland = [];
      const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
      for (let x = bx - 4; x <= bx + 4; x++) for (let y = by - 2; y <= by + 2; y++) for (let z = bz - 4; z <= bz + 4; z++) if (w.blocks.name(w.getState(x, y, z)) === 'farmland') this.farmland.push([x, y, z]);
    }
  }
  /** ValidateNearbyPoi: a remembered place within sixteen blocks that is no longer what it was is forgotten */
  private validatePois(h: VillagerHooks) {
    const pois = h.pois, prof = this.profession, act = this.activity();
    const check = (k: string, ok: (p: Poi) => boolean) => {
      const p = this.data[k] as P3 | undefined; if (!p || !near(this, p, 16)) return;
      const poi = pois.get(p[0], p[1], p[2]);
      if (!poi || !ok(poi)) this.data[k] = undefined;
    };
    check('job', (q) => q.type === prof);
    check('potential', (q) => (prof === 'none' ? q.type in JOB_SITES : q.type === prof));
    // the home is checked while resting, the meeting point while meeting
    if (act === 'rest') {
      check('home', (q) => q.type === 'home');
      const p = this.data.home as P3 | undefined;
      if (p && near(this, p, 16)) {
        const w = this.world, st = w.getState(p[0], p[1], p[2]);
        if (w.blocks.get(st, 'occupied') === 'true' && !this.sleeping) {
          this.data.home = undefined;
          // the bed's ticket goes too, unless a villager sleeps in it
          const taken = w.mobs.some((o) => o instanceof Villager && o.sleeping && (o.data.bed as P3)[0] === p[0] && (o.data.bed as P3)[1] === p[1] && (o.data.bed as P3)[2] === p[2]);
          if (!taken) pois.release(p[0], p[1], p[2], this.id);
        }
      }
    }
    if (act === 'meet') check('meet', (q) => q.type === 'meeting');
  }
  /**
   * AcquirePoi: once every second or two, the five nearest places of a kind with room within 48 blocks; the first a path
   * reaches is taken. Places that could not be reached wait a while (longer each time) before they are tried again.
   */
  private acquirePois(h: VillagerHooks, now: number) {
    const prof = this.profession, adult = !this.baby;
    if (adult && !this.data.job && !this.data.potential && prof !== 'nitwit') this.acquire(h, now, 'potential', (t) => (prof === 'none' ? t in JOB_SITES : t === prof), () => true, 1, false);
    if (!this.data.home) this.acquire(h, now, 'home', (t) => t === 'home', (p) => this.world.blocks.get(this.world.getState(p.x, p.y, p.z), 'occupied') !== 'true', 1, true);
    if (adult && !this.data.meet) this.acquire(h, now, 'meet', (t) => t === 'meeting', () => true, 6, true);
  }
  private acquire(h: VillagerHooks, now: number, k: string, types: (t: string) => boolean, valid: (p: Poi) => boolean, reach: number, happy: boolean) {
    const a = (this.acq[k] ??= { next: 0, retry: new Map() });
    if (a.next === 0) { a.next = now + this.rnd.int(20); return; }
    if (now < a.next) return;
    a.next = now + 20 + this.rnd.int(20);
    for (const [key, r] of a.retry) if (now - r.prev >= 400) a.retry.delete(key);
    const mark = (r: Retry) => { r.prev = now; r.delay = Math.min(r.delay + this.rnd.int(40) + 40, 400); r.next = now + r.delay; };
    const pois = h.pois, cands: Poi[] = [];
    for (const p of pois.near(types, this.x, this.y, this.z, 48, (q) => pois.free(q))) {
      const r = a.retry.get(pkey(p));
      if (r) { if (now < r.next) continue; mark(r); }
      cands.push(p); if (cands.length >= 5) break;
    }
    const list = cands.filter(valid);
    for (const p of list) {
      const path = this.nav.probe(p.x, p.y, p.z, reach);
      if (path && path.reached) {
        pois.claim(p, this.id); this.data[k] = [p.x, p.y, p.z]; a.retry.clear();
        if (happy) this.particles('happy_villager');
        return;
      }
    }
    for (const p of list) if (!a.retry.has(pkey(p))) { const r = { prev: 0, next: 0, delay: 0 }; mark(r); a.retry.set(pkey(p), r); }
  }
  /** AssignProfessionFromJobSite: at the potential job site, it becomes the job site, and the unemployed take its profession */
  private assignProfession(h: VillagerHooks) {
    const p = this.data.potential as P3 | undefined; if (!p || !near(this, p, 2)) return;
    this.data.potential = undefined; this.data.job = p;
    this.particles('happy_villager');
    if (this.profession !== 'none') return;
    const poi = h.pois.get(p[0], p[1], p[2]);
    if (poi && poi.type in JOB_SITES) this.setProfession(poi.type);
  }
  /** InteractWithDoor: wooden doors on the path are opened, and closed again once passed (unless another villager is coming through) */
  private doors() {
    const w = this.world, path = this.nav.path, open = (this.data.doors ??= []) as P3[];
    const isDoor = (x: number, y: number, z: number) => { const st = w.getState(x, y, z); return w.info.isA(w.blocks.name(st), 'DoorBlock') && w.blockTag(st, 'mob_interactable_doors') ? st : -1; };
    let from: { x: number; y: number; z: number } | null = null, to: { x: number; y: number; z: number } | null = null;
    if (path && path.nextNodeIndex > 0 && !path.isDone()) {
      const next = path.nextNode;
      if (this.doorNode === next) this.doorCooldown = 20; else if (--this.doorCooldown > 0) return;
      this.doorNode = next;
      from = path.nodes[path.nextNodeIndex - 1]; to = next;
      for (const n of [from, to]) {
        const st = isDoor(n.x, n.y, n.z); if (st < 0) continue;
        if (w.blocks.get(st, 'open') !== 'true') this.hooks?.setDoorOpen(n.x, n.y, n.z, true);
        if (!open.some((d) => d[0] === n.x && d[1] === n.y && d[2] === n.z)) open.push([n.x, n.y, n.z]);
      }
    } else if (!open.length) return;
    this.closeDoors(from, to);
  }
  /** InteractWithDoor.closeDoorsThatIHaveOpenedOrPassedThrough */
  closeDoors(from: { x: number; y: number; z: number } | null, to: { x: number; y: number; z: number } | null) {
    const w = this.world, open = (this.data.doors ??= []) as P3[];
    for (let i = open.length - 1; i >= 0; i--) {
      const [x, y, z] = open[i];
      if ((from && from.x === x && from.y === y && from.z === z) || (to && to.x === x && to.y === y && to.z === z)) continue;
      open.splice(i, 1);
      if ((x + 0.5 - this.x) ** 2 + (y + 0.5 - this.y) ** 2 + (z + 0.5 - this.z) ** 2 >= 9) continue;
      const st = w.getState(x, y, z);
      if (!w.info.isA(w.blocks.name(st), 'DoorBlock') || w.blocks.get(st, 'open') !== 'true') continue;
      // areOtherMobsComingThroughDoor
      const coming = w.mobs.some((o) => o !== this && o.def.type === 'villager' && (x + 0.5 - o.x) ** 2 + (y + 0.5 - o.y) ** 2 + (z + 0.5 - o.z) ** 2 < 4 && (() => {
        const p = o.nav.path; if (!p || p.isDone() || p.nextNodeIndex <= 0) return false;
        const a = p.nodes[p.nextNodeIndex - 1], b = p.nextNode; return (a.x === x && a.y === y && a.z === z) || (b.x === x && b.y === y && b.z === z);
      })());
      if (!coming) this.hooks?.setDoorOpen(x, y, z, false);
    }
  }
  /** Level.isVillage: within a section of one with a point of interest */
  inVillage(): boolean {
    const h = this.hooks; if (!h) return false;
    const sx = Math.floor(this.x) >> 4, sy = Math.floor(this.y) >> 4, sz = Math.floor(this.z) >> 4;
    return h.pois.near(isVillagePoi, this.x, this.y, this.z, 40).some((p) => Math.max(Math.abs((p.x >> 4) - sx), Math.abs((p.y >> 4) - sy), Math.abs((p.z >> 4) - sz)) <= 1);
  }
  /** the nearest point of interest, for a villager that strayed from its village */
  nearestPoi(): Poi | null { return this.hooks?.pois.near(isVillagePoi, this.x, this.y, this.z, 48)[0] ?? null; }
}

/** what a villager and a zombie villager pass on when one becomes the other (ZombieVillager and Zombie.convertVillagerToZombieVillager) */
export function copyVillagerData(from: Mob, to: Mob) {
  const d = from.data, j = (x: unknown) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  for (const k of ['vtype', 'prof', 'vlevel', 'xp']) if (d[k] !== undefined) to.data[k] = d[k];
  to.data.offers = j(d.offers); to.data.gossip = j(d.gossip);
}

/**
 * ZombieVillager.startConverting: a golden apple for a weakened zombie villager starts the cure, three to five minutes long,
 * with strength for that long (the cure sound is heard)
 */
export function startCure(m: Mob) {
  m.data.cure = m.rnd.int(2401) + 3600; m.data.cureByPlayer = true;
  m.effects.remove('weakness');
  m.effects.add({ id: 'strength', dur: m.data.cure, amp: 0 });
  m.world.sound('entity.zombie_villager.cure', m.x, m.eyeY, m.z, 1 + m.rnd.float(), m.rnd.float() * 0.7 + 0.3);
}
/** ZombieVillager.tick and getConversionProgress: iron bars and beds nearby speed it up; then finishConversion */
export function cureTick(m: Mob) {
  if (m.data.cure === undefined || !m.alive) return;
  let amount = 1;
  if (m.rnd.float() < 0.01) {
    const w = m.world, x0 = Math.trunc(m.x), y0 = Math.trunc(m.y), z0 = Math.trunc(m.z); let n = 0;
    for (let x = x0 - 4; x < x0 + 4 && n < 14; x++) for (let y = y0 - 4; y < y0 + 4 && n < 14; y++) for (let z = z0 - 4; z < z0 + 4 && n < 14; z++) {
      if (!w.blockTag(w.getState(x, y, z), 'speeds_up_zombie_villager_curing')) continue;
      if (m.rnd.float() < 0.3) amount++;
      n++;
    }
  }
  m.data.cure -= amount;
  if (m.data.cure > 0) return;
  // finishConversion: a villager with all the zombie villager kept, a little sick, and grateful to the player who cured it
  const v = m.world.convert(m, 'villager', 'entity.zombie_villager.converted', false) as Villager | null;
  if (!v) return;
  // (Mob.dropPreservedEquipment: what it picked up itself falls where it was; what has Curse of Binding goes into the villager's
  // inventory instead, at the slot's index within its kind (InventoryCarrier.getSlot 300 and up))
  const kept = m.data.gearDrop as boolean[] | undefined, ar = m.data.armor as (ItemStack | null)[] | undefined;
  const hand = m.hand ? (m.data.handStack as ItemStack | undefined) ?? { id: m.hand, count: 1 } : null, off = m.data.offhand ? (m.data.offStack as ItemStack | undefined) ?? { id: m.data.offhand as string, count: 1 } : null;
  for (const [st, slot, index] of [[hand, 4, 0], [off, 5, 1], [ar?.[3], 3, 0], [ar?.[2], 2, 1], [ar?.[1], 1, 2], [ar?.[0], 0, 3]] as [ItemStack | null | undefined, number, number][]) {
    if (!st) continue;
    if (m.world.bound?.(st)) { if (index < v.inv.length) v.inv[index] = { ...st }; }
    else if (kept?.[slot]) m.world.spawnItem(m.x, m.y, m.z, { ...st });
  }
  copyVillagerData(m, v);
  v.effects.add({ id: 'nausea', dur: 200, amp: 0 });
  if (m.data.cureByPlayer) { v.gossip('major_positive', 20); v.gossip('minor_positive', 25); const adv = m.world.adv; adv?.curedZombieVillager(adv.mobEnt(m), adv.mobEnt(v)); }
}

// ---------------------------------------------------------------- the activities
/** a piece of behaviour one of the activities runs for a while (a Behavior of a RunOne) */
interface Task { start(): boolean; tick(): boolean; stop?(): void }
/** walk somewhere (a walk target), for at most some ticks */
function walkTask(v: Villager, to: () => P3 | null, speed: number, close: number, max = 400): Task {
  let t = 0;
  return {
    start: () => { const p = to(); return !!p && v.nav.moveTo(p[0], p[1], p[2], speed, close); },
    tick: () => ++t < max && !v.nav.isDone(),
    stop: () => v.nav.stop(),
  };
}
const nothing = (v: Villager, min: number, max: number): Task => { let t = 0; return { start: () => { t = min + v.rnd.int(max - min + 1); return true; }, tick: () => --t > 0 }; };
/** VillageBoundRandomStroll: a random spot in the village, or towards the village for a villager outside it */
function strollTask(v: Villager, speed: number, h = 10, vert = 7): Task {
  return walkTask(v, () => {
    if (v.inVillage()) return landRandomPos(v, h, vert);
    const p = v.nearestPoi();
    return p ? defaultRandomPosTowards(v, h, vert, p.x + 0.5, p.y, p.z + 0.5, Math.PI / 2) : landRandomPos(v, h, vert);
  }, speed, 0);
}
/** StrollAroundPoi: within some distance of a place, a random spot nearby now and then */
function strollAroundTask(v: Villager, key: string, maxDist: number): Task {
  return walkTask(v, () => { const p = v.data[key] as P3 | undefined; return p && near(v, p, maxDist) ? landRandomPos(v, 8, 6) : null; }, 0.4, 1);
}
/** StrollToPoi: back to the place itself when within ten blocks */
function strollToTask(v: Villager, key: string): Task {
  return walkTask(v, () => { const p = v.data[key] as P3 | undefined; return p && near(v, p, 10) ? [p[0] + 0.5, p[1], p[2] + 0.5] : null; }, 0.4, 1);
}
/** the nearest visible villager within eight blocks that fits */
function villagerNear(v: Villager, ok: (o: Villager) => boolean): Villager | null {
  let best: Villager | null = null, bd = 64;
  for (const o of v.world.mobs) if (o !== v && o instanceof Villager && o.alive && ok(o)) { const d = v.distSq(o.x, o.y, o.z); if (d < bd && v.canSee(o.x, o.eyeY, o.z)) { bd = d; best = o; } }
  return best;
}
/** BehaviorUtils.lockGazeAndWalkToEachOther: both look at each other and walk until two blocks apart */
function lockGaze(a: Villager, b: Villager) {
  a.lookCtl.setLookAt(b.x, b.eyeY, b.z); b.lookCtl.setLookAt(a.x, a.eyeY, a.z);
  if (a.distSq(b.x, b.y, b.z) > 4) { if (a.nav.isDone()) a.nav.moveTo(b.x, b.y, b.z, 0.5, 1); } else a.nav.stop();
}
/**
 * InteractWith (another villager) then TradeWithVillager: walk over, look at each other, swap gossip; one with food to spare
 * (or a farmer) throws half a stack to one that wants more, a farmer passes on wheat, and what the other's trade needs goes too
 */
function interactTask(v: Villager): Task {
  let o: Villager | null = null, t = 0;
  return {
    start: () => { o = villagerNear(v, () => true); if (!o) return false; t = 0; return true; },
    tick: () => {
      if (!o || !o.alive || ++t > 300) return false;
      lockGaze(v, o);
      if (v.distSq(o.x, o.y, o.z) > 5) return true;
      v.gossipWith(o);
      const farmer = v.profession === 'farmer', other = o;
      if (v.hasExcessFood() && (farmer || other.wantsMoreFood())) v.throwHalf((s) => v.nutrition(s.id) > 0, other);
      if (farmer && v.countItem('wheat') > 32) v.throwHalf((s) => s.id === 'wheat', other);
      const mine = REQUESTED[v.profession] ?? [], theirs = (REQUESTED[other.profession] ?? []).filter((i) => !mine.includes(i));
      if (theirs.length) v.throwHalf((s) => theirs.includes(s.id), other);
      return t < 60;
    },
    stop: () => v.nav.stop(),
  };
}
/** InteractWith for a partner both of them able to breed, then VillagerMakeLove: hearts for a quarter of a minute, then a child if a bed is free */
function loveTask(v: Villager): Task {
  let o: Villager | null = null, birth = 0, started = false;
  return {
    start: () => {
      if (!v.canBreed()) return false;
      o = villagerNear(v, (q) => q.canBreed() && !q.baby && !q.heldBy); if (!o) return false;
      started = false; return true;
    },
    tick: () => {
      const now = v.world.gameTime();
      if (!o || !o.alive || !v.canBreed() || !o.canBreed()) return false;
      if (!started) {
        // walking over (InteractWith); the behaviour starts once they are close
        lockGaze(v, o);
        if (v.distSq(o.x, o.y, o.z) > 4) return v.distSq(o.x, o.y, o.z) < 100;
        started = true; birth = now + 275 + v.rnd.int(50);
      }
      if (now > birth + 1) return false;
      o.heldBy = v; o.heldUntil = now + 2; o.nav.stop();
      if (v.distSq(o.x, o.y, o.z) > 5) return true;
      lockGaze(v, o);
      if (now >= birth) { v.eatAndDigestFood(); o.eatAndDigestFood(); giveBirth(v, o); return false; }
      if (v.rnd.int(35) === 0) { o.particles('heart'); v.particles('heart'); }
      return true;
    },
    stop: () => { v.nav.stop(); if (o && o.heldBy === v) o.heldBy = null; },
  };
}
/** VillagerMakeLove.tryToGiveBirth: a free bed a path reaches within 48 blocks, else they are angry */
function giveBirth(v: Villager, o: Villager) {
  const h = v.hooks; if (!h) return;
  const bed = h.pois.near((t) => t === 'home', v.x, v.y, v.z, 48, (p) => h.pois.free(p)).find((p) => { const path = v.nav.probe(p.x, p.y, p.z, 1); return !!path && path.reached; });
  if (!bed) { o.particles('angry_villager'); v.particles('angry_villager'); return; }
  const child = v.world.spawn('villager', v.x, v.y, v.z, true) as Villager | null;
  if (!child) return;
  // Villager.getBreedOffspring: the biome's type half the time, else one parent's
  const roll = Math.random();
  child.data.vtype = roll < 0.5 ? villagerTypeOf(v.world.biomeAt(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z))) : roll < 0.75 ? v.vtype : o.vtype;
  child.data.prof = 'none';
  v.age = 6000; o.age = 6000; child.age = -24000;
  h.pois.claim(bed, child.id); child.data.home = [bed.x, bed.y, bed.z];
  child.particles('heart');
}
/** JumpOnBed: a child runs to the nearest bed and bounces on it three to six times */
function jumpOnBedTask(v: Villager): Task {
  let bed: Poi | null = null, reach = 0, jumps = 0, cool = 0;
  const w = v.world, jumpable = (x: number, y: number, z: number) => w.blockTag(w.getState(x, y, z), 'villager_babies_can_jump_on_bed');
  const onOrOver = () => { const x = Math.floor(v.x), y = Math.floor(v.y), z = Math.floor(v.z); return jumpable(x, y, z) || jumpable(x, y - 1, z); };
  return {
    start: () => {
      if (!v.baby) return false;
      bed = v.hooks?.pois.near((t) => t === 'home', v.x, v.y, v.z, 16)[0] ?? null; if (!bed) return false;
      reach = 100; jumps = 3 + v.rnd.int(4); cool = 0;
      v.nav.moveTo(bed.x + 0.5, bed.y, bed.z + 0.5, 0.5, 0); return true;
    },
    tick: () => {
      if (!bed || !jumpable(bed.x, bed.y, bed.z)) return false;
      if (!onOrOver()) { if (--reach <= 0) return false; if (v.nav.isDone()) v.nav.moveTo(bed.x + 0.5, bed.y, bed.z + 0.5, 0.5, 0); return true; }
      if (jumps <= 0) return false;
      if (cool > 0) cool--;
      else if (jumpable(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z))) { v.jumpNext = true; jumps--; cool = 5; }
      return true;
    },
    stop: () => v.nav.stop(),
  };
}
/** PlayTagWithOtherKids: children chase one another about */
function tagTask(v: Villager): Task {
  let o: Villager | null = null, t = 0;
  return {
    start: () => { o = villagerNear(v, (q) => q.baby); if (!o) return false; t = 100 + v.rnd.int(100); return true; },
    tick: () => { if (!o || !o.alive || --t <= 0) return false; if (v.nav.isDone() || v.rnd.int(10) === 0) v.nav.moveTo(o.x, o.y, o.z, 0.6, 1); return true; },
    stop: () => v.nav.stop(),
  };
}
/** a weighted pick of the tasks of a RunOne */
function runOne(v: Villager, list: [() => Task, number][]): Task | null {
  let total = 0; for (const [, w] of list) total += w;
  let r = v.rnd.int(total);
  for (const [make, w] of list) { r -= w; if (r < 0) return make(); }
  return null;
}

/** what every activity shares: one task at a time; between tasks a wanted item within four blocks is fetched (GoToWantedItem) */
abstract class ActivityGoal extends Goal {
  protected task: Task | null = null;
  constructor(protected v: Villager) { super(); this.flags = MOVE; }
  abstract active(): boolean;
  canUse() { const v = this.v; return this.active() && !v.trading && !v.heldBy && !v.data.panic; }
  canContinue() { return this.canUse(); }
  everyTick() { return true; }
  start() { this.task = null; }
  stop() { this.task?.stop?.(); this.task = null; this.v.nav.stop(); }
  protected abstract choose(): Task | null;
  /** behaviours that run beside the task (the walk back to the job site, sleeping); true when they took this tick */
  protected always(): boolean { return false; }
  /** the package whose GiveGiftToHero this is (work, meet and idle have one) */
  protected giftPackage(): string | null { return null; }
  tick() {
    const pkg = this.giftPackage();
    if (pkg && this.v.giftTick(pkg)) { if (this.task) { this.task.stop?.(); this.task = null; } return; }
    if (this.always()) return;
    if (this.task) { if (this.task.tick()) return; this.task.stop?.(); this.task = null; }
    if (this.wanted()) return;
    const t = this.choose();
    if (t && t.start()) this.task = t;
  }
  /** GoToWantedItem: the nearest wanted item in sight within four blocks */
  private wanted(): boolean {
    const v = this.v, h = v.hooks; if (!h || !v.world.mobGriefing()) return false;
    const b = v.box(), list = h.items([b[0] - 4, b[1] - 4, b[2] - 4, b[3] + 4, b[4] + 4, b[5] + 4]).filter((i) => v.wantsToPickUp(i.stack) && v.distSq(i.x, i.y, i.z) < 16 && blockWithin(Math.floor(i.x), Math.floor(i.z)) && v.canSee(i.x, i.y + 0.125, i.z));
    if (!list.length) return false;
    list.sort((a, c) => v.distSq(a.x, a.y, a.z) - v.distSq(c.x, c.y, c.z));
    const it = list[0];
    const t = walkTask(v, () => [it.x, it.y, it.z], 0.5, 0, 100);
    if (!t.start()) return false;
    this.task = t; return true;
  }
}
/** the work package: about the job site (WorkAtPoi, StrollAroundPoi, StrollToPoi, farmers in their fields), never far from it */
class WorkGoal extends ActivityGoal {
  private lastCheck = -1000; private cantReach = 0;
  active() { return this.v.activity() === 'work' && !!this.v.data.job; }
  protected giftPackage() { return 'work'; }
  /** SetWalkTargetFromBlockMemory(JOB_SITE, 9, 100, 1200): back to within nine blocks; a job site out of reach for long is given up */
  protected always(): boolean {
    const v = this.v, p = v.data.job as P3 | undefined; if (!p || this.task) return false;
    const d = manhattan(v, p);
    if (d > 100) { const q = defaultRandomPosTowards(v, 15, 7, p[0] + 0.5, p[1], p[2] + 0.5, Math.PI / 2); if (q && v.nav.isDone()) v.nav.moveTo(q[0], q[1], q[2], 0.5, 9); return true; }
    if (d > 9) {
      if (v.nav.isDone() && !v.nav.moveTo(p[0] + 0.5, p[1], p[2] + 0.5, 0.5, 9)) {
        if (++this.cantReach > 60) { v.hooks?.pois.release(p[0], p[1], p[2], v.id); v.data.job = undefined; this.cantReach = 0; }
      } else this.cantReach = 0;
      return true;
    }
    return false;
  }
  protected choose(): Task | null {
    const v = this.v, farmer = v.profession === 'farmer';
    const list: [() => Task, number][] = [[() => this.workAtPoi(), 7], [() => strollAroundTask(v, 'job', 4), 2], [() => strollToTask(v, 'job'), 5]];
    if (v.farmland.length) { list.push([() => this.strollToFarmland(), 5]); list.push([() => this.harvest(), farmer ? 2 : 5]); }
    return runOne(v, list);
  }
  /** WorkAtPoi (WorkAtComposter for farmers): every fifteen seconds at most, beside the workstation: its sound, its use, a restock */
  private workAtPoi(): Task {
    const v = this.v; let t = 0;
    return {
      start: () => {
        const now = v.world.gameTime(), p = v.data.job as P3 | undefined;
        if (!p || now - this.lastCheck < 300 || v.rnd.int(2) !== 0) return false;
        this.lastCheck = now;
        if (!near(v, p, 1.73)) return false;
        v.playSound('entity.villager.work_' + v.profession);
        if (v.profession === 'farmer') this.useComposter(p);
        if (v.shouldRestock()) v.restock();
        t = 60; return true;
      },
      tick: () => { const p = v.data.job as P3 | undefined; if (p) v.lookCtl.setLookAt(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5); return --t > 0; },
    };
  }
  /** WorkAtComposter: wheat into bread (three for one, three at a time), then seeds into the composter (ten of each kept) */
  private useComposter(p: P3) {
    const v = this.v, w = v.world, h = v.hooks; if (!h) return;
    let st = w.getState(p[0], p[1], p[2]); if (w.blocks.name(st) !== 'composter') return;
    if (v.countItem('bread') <= 36) {
      const make = Math.min(3, Math.floor(v.countItem('wheat') / 3));
      if (make > 0) { v.removeItem('wheat', make * 3); const left = v.addItem({ id: 'bread', count: make }); if (left > 0) w.spawnItem(v.x, v.y + 0.5, v.z, { id: 'bread', count: left }); }
    }
    if (w.blocks.get(st, 'level') === '8') st = h.extractCompost(p[0], p[1], p[2], st, v);
    const before = st, seen = [0, 0], inv = v.inv; let budget = 20;
    for (let i = inv.length - 1; i >= 0 && budget > 0; i--) {
      const s = inv[i]; const k = s ? COMPOSTABLE.indexOf(s.id) : -1; if (!s || k < 0) continue;
      seen[k] += s.count;
      const use = Math.min(seen[k] - 10, budget, s.count); if (use <= 0) continue;
      budget -= use;
      for (let j = 0; j < use; j++) {
        if (+(w.blocks.get(st, 'level') ?? 0) >= 7) break;
        st = h.compost(p[0], p[1], p[2], st, s.id, v); s.count--;
        if (+(w.blocks.get(st, 'level') ?? 0) === 7) { if (s.count <= 0) inv[i] = null; h.compostEffects(p[0], p[1], p[2], st !== before); return; }
      }
      if (s.count <= 0) inv[i] = null;
    }
    h.compostEffects(p[0], p[1], p[2], st !== before);
  }
  /** StrollToPoiList(SECONDARY_JOB_SITE): to some farmland within six blocks of the job site */
  private strollToFarmland(): Task {
    const v = this.v;
    return walkTask(v, () => {
      const p = v.data.job as P3 | undefined; if (!p) return null;
      const near6 = v.farmland.filter((f) => Math.abs(f[0] - p[0]) + Math.abs(f[1] - p[1]) + Math.abs(f[2] - p[2]) <= 6);
      const f = near6.length ? near6[v.rnd.int(near6.length)] : null; return f ? [f[0] + 0.5, f[1] + 1, f[2] + 0.5] : null;
    }, 0.5, 1);
  }
  /** HarvestFarmland: ripe crops and bare farmland right about a farmer; ripe ones are broken, bare ones sown */
  private harvest(): Task {
    const v = this.v, w = v.world, b = w.blocks;
    let spots: P3[] = [], at: P3 | null = null, worked = 0, nextOk = 0;
    const ripe = (st: number) => { const n = b.name(st), age = b.get(st, 'age'); if (age === undefined || !w.info.isA(n, 'CropBlock')) return false; return age === (n === 'beetroots' ? '3' : '7'); };
    const bare = (x: number, y: number, z: number) => b.name(w.getState(x, y, z)) === 'air' && b.name(w.getState(x, y - 1, z)) === 'farmland';
    const pick = () => (spots.length ? spots[v.rnd.int(spots.length)] : null);
    return {
      start: () => {
        if (!w.mobGriefing() || v.profession !== 'farmer') return false;
        const bx = Math.floor(v.x), by = Math.floor(v.y), bz = Math.floor(v.z); spots = [];
        for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
          const px = bx + x, py = by + y, pz = bz + z;
          if (ripe(w.getState(px, py, pz)) || bare(px, py, pz)) spots.push([px, py, pz]);
        }
        at = pick(); if (!at) return false;
        worked = 0; nextOk = 0; v.nav.moveTo(at[0] + 0.5, at[1], at[2] + 0.5, 0.5, 1); return true;
      },
      tick: () => {
        const now = w.gameTime(), p = at;
        if (!p) return false;
        v.lookCtl.setLookAt(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5);
        if (!near(v, p, 1)) { if (v.nav.isDone()) v.nav.moveTo(p[0] + 0.5, p[1], p[2] + 0.5, 0.5, 1); return ++worked < 200; }
        if (now > nextOk) {
          if (ripe(w.getState(p[0], p[1], p[2]))) w.destroyBlock(p[0], p[1], p[2], true, v);
          if (bare(p[0], p[1], p[2]) && v.hasFarmSeeds()) {
            const inv = v.inv;
            for (let i = 0; i < inv.length; i++) {
              const s = inv[i]; if (!s || !w.inTag(s.id, 'villager_plantable_seeds')) continue;
              const crop = SEED_CROPS[s.id]; if (!crop || !b.has(crop)) continue;
              w.setBlock(p[0], p[1], p[2], b.id(crop));
              w.gameEvent?.('block_place', p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, v, b.id(crop));
              w.sound('item.crop.plant', p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, 1, 1);
              s.count--; if (s.count <= 0) inv[i] = null;
              break;
            }
          }
          const after = w.getState(p[0], p[1], p[2]);
          if (w.info.isA(b.name(after), 'CropBlock') && !ripe(after)) {
            spots = spots.filter((q) => q !== p); at = pick();
            if (at) { nextOk = now + 20; v.nav.moveTo(at[0] + 0.5, at[1], at[2] + 0.5, 0.5, 1); }
          }
        }
        return ++worked < 200;
      },
      stop: () => v.nav.stop(),
    };
  }
}
/** the meet package: to within six blocks of the bell, strolling about it and talking with the others there */
class MeetGoal extends ActivityGoal {
  active() { return this.v.activity() === 'meet' && !!this.v.data.meet; }
  protected giftPackage() { return 'meet'; }
  protected always(): boolean {
    const v = this.v, p = v.data.meet as P3 | undefined; if (!p || this.task) return false;
    const d = manhattan(v, p);
    if (d > 100) { const q = defaultRandomPosTowards(v, 15, 7, p[0] + 0.5, p[1], p[2] + 0.5, Math.PI / 2); if (q && v.nav.isDone()) v.nav.moveTo(q[0], q[1], q[2], 0.5, 6); return true; }
    if (d > 6) { if (v.nav.isDone()) v.nav.moveTo(p[0] + 0.5, p[1], p[2] + 0.5, 0.5, 6); return true; }
    return false;
  }
  protected choose(): Task | null {
    const v = this.v;
    // StrollAroundPoi about the bell, and SocializeAtBell: someone else there to talk to
    return runOne(v, [[() => strollAroundTask(v, 'meet', 40), 2], [() => interactTask(v), 2], [() => nothing(v, 20, 60), 1]]);
  }
}
/**
 * The pre-raid, raid and hide packages. Before a raid: the bell is rung (one tick in twenty within three blocks of it) and
 * the villagers gather about it. In a raid: each hides in a house (LocateHidingPlace: a bed within two blocks, any within
 * 24, or its own); after a victory they come out under the sky to cheer and send up fireworks
 * (CelebrateVillagersSurvivedRaid). After a bell rang: fifteen seconds hidden at a bed (SetHiddenState), or fifteen of trying.
 */
class RaidGoal extends ActivityGoal {
  private hidePlace: P3 | null = null; private hidden = 0;
  active() { const a = this.v.activity(); return a === 'raid' || a === 'pre_raid' || a === 'hide'; }
  stop() { super.stop(); this.hidePlace = null; this.hidden = 0; }
  protected always(): boolean {
    const v = this.v, w = v.world, r = w.raids, raid = r?.raidAt(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z)) ?? null, a = v.activity(), now = w.gameTime();
    if (a === 'pre_raid') {
      const m = v.data.meet as P3 | undefined;
      if (m && r && v.rnd.float() > 0.95 && (m[0] - Math.floor(v.x)) ** 2 + (m[1] - Math.floor(v.y)) ** 2 + (m[2] - Math.floor(v.z)) ** 2 < 9) r.ringBell(m[0], m[1], m[2]);
      if (v.nav.isDone()) {
        if (m && manhattan(v, m) <= 150 && v.rnd.int(8) < 6) v.nav.moveTo(m[0] + 0.5, m[1], m[2] + 0.5, 0.75, 2);
        else { const q = landRandomPos(v, 10, 7); if (q) v.nav.moveTo(q[0], q[1], q[2], 0.75); }
      }
      return true;
    }
    if (a === 'raid') {
      if (raid?.victory) {
        // CelebrateVillagersSurvivedRaid: under the open sky, a cheer now and then and a firework of a random colour
        const sky = w.canSeeSky(Math.floor(v.x), Math.floor(v.eyeY), Math.floor(v.z));
        if (sky) {
          if (v.rnd.int(100) === 0) v.playSound('entity.villager.celebrate');
          if (v.rnd.int(200) === 0 && r) r.celebrationRocket(v.x, v.eyeY, v.z, FIREWORK_COLORS[v.rnd.int(16)], v.rnd.int(3));
        } else if (v.nav.isDone()) { const q = landRandomPos(v, 10, 7); if (q) v.nav.moveTo(q[0], q[1], q[2], 0.55); }
        return true;
      }
      if (raid && raid.active && !raid.over) this.locateHidingPlace(24, 0.7, 1);
      return true;
    }
    if (a === 'hide') {
      const heard = v.data.heardBell as number;
      // SetHiddenState: fifteen seconds at the place (or fifteen seconds of trying), then back to the day's schedule
      if (this.hidden > 300 || heard + 300 <= now) { v.data.heardBell = undefined; this.hidePlace = null; this.hidden = 0; return true; }
      if (this.hidePlace && (this.hidePlace[0] + 0.5 - v.x) ** 2 + (this.hidePlace[1] + 0.5 - v.y) ** 2 + (this.hidePlace[2] + 0.5 - v.z) ** 2 < 9) this.hidden++;
      this.locateHidingPlace(32, 0.625, 2);
      return true;
    }
    return false;
  }
  /** LocateHidingPlace: a bed within reach, else a random one within the radius, else its own; walked to unless close */
  private locateHidingPlace(radius: number, speed: number, close: number) {
    const v = this.v, h = v.hooks; if (!h || !v.nav.isDone()) return;
    const bx = Math.floor(v.x), by = Math.floor(v.y), bz = Math.floor(v.z), near = (p: { x: number; y: number; z: number }) => (p.x + 0.5 - v.x) ** 2 + (p.y + 0.5 - v.y) ** 2 + (p.z + 0.5 - v.z) ** 2 < close * close;
    const closeBed = h.pois.near((t) => t === 'home', bx, by, bz, close + 1).find(near);
    let p: P3 | null = closeBed ? [closeBed.x, closeBed.y, closeBed.z] : null;
    if (!p) { const list = h.pois.near((t) => t === 'home', bx, by, bz, radius); if (list.length) { const q = list[v.rnd.int(list.length)]; p = [q.x, q.y, q.z]; } }
    if (!p && v.data.home) p = v.data.home as P3;
    if (!p) return;
    this.hidePlace = p;
    if ((p[0] + 0.5 - v.x) ** 2 + (p[1] + 0.5 - v.y) ** 2 + (p[2] + 0.5 - v.z) ** 2 >= close * close) v.nav.moveTo(p[0] + 0.5, p[1], p[2] + 0.5, speed, close);
  }
  protected choose(): Task | null { return null; }
}
/** DyeColor.getFireworkColor */
const FIREWORK_COLORS = [15790320, 15435844, 12801229, 6719955, 14602026, 4312372, 14188952, 4408131, 11250603, 2651799, 8073150, 2437522, 5320730, 3887386, 11743532, 1973019];
/** the idle package: talking with other villagers, courting one, strolling about the village, a rest */
class IdleGoal extends ActivityGoal {
  active() { return this.v.activity() === 'idle'; }
  protected giftPackage() { return 'idle'; }
  protected choose(): Task | null {
    const v = this.v;
    return runOne(v, [[() => interactTask(v), 2], [() => loveTask(v), 1], [() => strollTask(v, 0.5), 1], [() => interactTask(v), 1], [() => jumpOnBedTask(v), 1], [() => nothing(v, 30, 60), 1]]);
  }
}
/** the play package of the young: tag with the other children, bouncing on beds, running about */
class PlayGoal extends ActivityGoal {
  active() { return this.v.activity() === 'play'; }
  protected choose(): Task | null {
    const v = this.v;
    return runOne(v, [[() => tagTask(v), 5], [() => interactTask(v), 2], [() => strollTask(v, 0.5), 1], [() => jumpOnBedTask(v), 2], [() => nothing(v, 20, 40), 2]]);
  }
}
/** the rest package: home to the bed and asleep in it (SleepInBed); without a bed a slow wander indoors (InsideBrownianWalk) */
class RestGoal extends ActivityGoal {
  private cantReach = 0; private nextOk = 0;
  active() { return this.v.activity() === 'rest'; }
  stop() { super.stop(); if (this.v.sleeping) { this.v.stopSleeping(); this.nextOk = this.v.world.gameTime() + 40; } }
  protected always(): boolean {
    const v = this.v, w = v.world, p = v.data.home as P3 | undefined, now = w.gameTime();
    if (v.sleeping) return true;
    if (!p) return false;
    // SleepInBed: close by, the bed free, not just woken
    const st = w.getState(p[0], p[1], p[2]), since = now - (v.data.lastWoken ?? -1e9);
    if (near(v, p, 2) && w.info.isA(w.blocks.name(st), 'BedBlock') && w.blocks.get(st, 'occupied') !== 'true' && !(since > 0 && since < 100) && now > this.nextOk) {
      v.closeDoors(null, null); v.startSleeping(p); return true;
    }
    // SetWalkTargetFromBlockMemory(HOME, 1, 150, 1200)
    const d = manhattan(v, p);
    if (d > 150) { const q = defaultRandomPosTowards(v, 15, 7, p[0] + 0.5, p[1], p[2] + 0.5, Math.PI / 2); if (q && v.nav.isDone()) v.nav.moveTo(q[0], q[1], q[2], 0.5, 1); return true; }
    if (v.nav.isDone() && !v.nav.moveTo(p[0] + 0.5, p[1], p[2] + 0.5, 0.5, 1)) {
      if (++this.cantReach > 60) { v.hooks?.pois.release(p[0], p[1], p[2], v.id); v.data.home = undefined; this.cantReach = 0; }
    } else this.cantReach = 0;
    return true;
  }
  protected choose(): Task | null {
    const v = this.v;
    const indoors = () => (v.world.canSeeSky(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z)) ? null : landRandomPos(v, 1, 1));
    return runOne(v, [[() => walkTask(v, indoors, 0.5, 0, 60), 4], [() => strollTask(v, 0.5), 2], [() => nothing(v, 20, 40), 2]]);
  }
}
/** GoToPotentialJobSite: to the workstation it means to take, for up to a minute; given up, the place is free again */
class TakeJobGoal extends Goal {
  private time = 0;
  constructor(private v: Villager) { super(); this.flags = MOVE; }
  private ok() { const v = this.v, a = v.activity(); return !!v.data.potential && !v.sleeping && !v.trading && !v.data.panic && (a === 'idle' || a === 'work' || a === 'play'); }
  canUse() { return this.ok(); }
  canContinue() { return this.ok() && this.time < 1200; }
  start() { this.time = 0; }
  everyTick() { return true; }
  tick() {
    const v = this.v, p = v.data.potential as P3 | undefined; if (!p) return;
    this.time++;
    if (v.nav.isDone()) v.nav.moveTo(p[0] + 0.5, p[1], p[2] + 0.5, 0.5, 1);
  }
  stop() {
    const v = this.v, p = v.data.potential as P3 | undefined;
    if (p) { v.hooks?.pois.release(p[0], p[1], p[2], v.id); v.data.potential = undefined; }
    v.nav.stop();
  }
}
/** VillagerPanicTrigger and the panic package: away from a monster that came too near, or whatever hurt it */
class PanicGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  constructor(private v: Villager) { super(); this.flags = MOVE; }
  private threat(): { x: number; z: number } | null {
    const v = this.v;
    if (v.lastHurtByMob && v.tickCount - v.lastHurtByMobStamp < 100) return v.lastHurtByMob;
    if (v.recentDamage()) return { x: v.x + v.rnd.float() - 0.5, z: v.z + v.rnd.float() - 0.5 };
    let best: Mob | null = null, bd = Infinity;
    for (const o of v.world.mobs) {
      const d = HOSTILE_DIST[o.def.type]; if (d === undefined || !o.alive) continue;
      const dd = v.distSq(o.x, o.y, o.z); if (dd < d * d && dd < bd && v.canSee(o.x, o.eyeY, o.z)) { bd = dd; best = o; }
    }
    return best;
  }
  canUse() {
    const v = this.v; if (v.sleeping) return false;
    const t = this.threat(); if (!t) { v.data.panic = false; return false; }
    const p = defaultPosAway(v, 16, 7, t.x, t.z) ?? landRandomPos(v, 2, 2);
    if (!p) return false;
    this.pos = p; v.data.panic = true; return true;
  }
  canContinue() { return !this.v.nav.isDone(); }
  start() { this.v.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], 0.75); }
  stop() { this.v.data.panic = !!this.threat(); }
}
/** LookAndFollowTradingPlayerSink: still and looking at the player while the trading screen is open */
class TradeGoal extends Goal {
  constructor(private v: Villager) { super(); this.flags = MOVE | LOOK | JUMP; }
  canUse() { return this.v.trading && this.v.alive; }
  start() { this.v.nav.stop(); }
  everyTick() { return true; }
  tick() { const p = this.v.world.player; this.v.lookCtl.setLookAt(p.x, p.eyeY, p.z); this.v.nav.stop(); }
}
/**
 * SetLookAndInteract and ShowTradesToPlayer: a player within four blocks is looked at, and what the player holds that one of
 * the trades asks for brings the wares of those trades into the villager's hands, one after another every two seconds
 */
class ShowTradesGoal extends Goal {
  private items: string[] = []; private idx = 0; private cycle = 0; private look = 0; private held: string | null | undefined = undefined;
  constructor(private v: Villager) { super(); this.flags = LOOK; }
  private ok(): boolean {
    const v = this.v, p = v.world.player, a = v.activity();
    return v.alive && p.alive && !v.baby && !v.sleeping && !v.trading && !v.data.panic && a !== 'rest' && a !== 'play' && v.distSq(p.x, p.y, p.z) <= 17 && v.canSee(p.x, p.eyeY, p.z);
  }
  canUse() { const v = this.v, p = v.world.player; return this.ok() && v.distSq(p.x, p.y, p.z) <= 16; }
  canContinue() { return this.ok() && this.look > 0; }
  start() { this.idx = 0; this.cycle = 0; this.look = 40; this.held = undefined; }
  stop() { this.v.hand = null; }
  everyTick() { return true; }
  tick() {
    const v = this.v, p = v.world.player, item = p.held ?? null;
    v.lookCtl.setLookAt(p.x, p.eyeY, p.z);
    if (this.held === undefined || item !== this.held) {
      this.held = item; this.items = [];
      if (item) {
        for (const o of v.offers) if (o.uses < o.maxUses && (o.a.id === item || o.b?.id === item)) this.items.push(o.result.id);
        if (this.items.length) { this.look = 900; this.idx = 0; v.hand = this.items[0]; }
      }
    }
    if (this.items.length) { if (this.items.length >= 2 && ++this.cycle >= 40) { this.idx = (this.idx + 1) % this.items.length; this.cycle = 0; v.hand = this.items[this.idx]; } }
    else { v.hand = null; this.look = Math.min(this.look, 40); }
    this.look--;
  }
}
/** a villager courted by another stands still and looks back */
class HeldGoal extends Goal {
  constructor(private v: Villager) { super(); this.flags = MOVE | LOOK; }
  canUse() { return !!this.v.heldBy; }
  everyTick() { return true; }
  tick() { const o = this.v.heldBy; if (o) { this.v.lookCtl.setLookAt(o.x, o.eyeY, o.z); this.v.nav.stop(); } }
}

export function villagerGoals(m: Mob) {
  const v = m as Villager;
  v.goals.add(0, new FloatGoal(v));
  v.goals.add(1, new TradeGoal(v));
  v.goals.add(1, new PanicGoal(v));
  v.goals.add(2, new RaidGoal(v));
  v.goals.add(2, new HeldGoal(v));
  v.goals.add(2, new TakeJobGoal(v));
  v.goals.add(3, new RestGoal(v));
  v.goals.add(3, new WorkGoal(v));
  v.goals.add(3, new MeetGoal(v));
  v.goals.add(4, new IdleGoal(v));
  v.goals.add(4, new PlayGoal(v));
  v.goals.add(5, new ShowTradesGoal(v));
  v.goals.add(6, new LookAtPlayerGoal(v, 8));
  v.goals.add(8, new RandomLookAroundGoal(v));
}

export function villagers(): Record<string, MobDef> {
  return {
    villager: {
      type: 'villager', shadow: 0.5, width: 0.6, height: 1.95, eye: 1.62, babyWidth: 0.49, babyHeight: 0.98, babyEye: 0.63, maxHealth: 20, speed: 0.5,
      sounds: { ambient: 'entity.villager.ambient', hurt: 'entity.villager.hurt', death: 'entity.villager.death' }, food: '', category: 'misc', ambientInterval: 80,
      goals: villagerGoals, create: (w, d) => new Villager(w, d),
      finalize: (m, biome) => (m as Villager).finalizeType(biome),
    },
  };
}
