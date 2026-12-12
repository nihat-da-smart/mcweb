// The wandering trader (WanderingTrader) and its spawner (WanderingTraderSpawner): every day or so one may turn up near the
// player, by the village bell when there is one, with two trader llamas, sell wares from the wandering_trader trade sets
// for two days, drink invisibility at night and milk in the morning, and keep away from zombies and illagers.
import { Mob, MobDef, MobWorld, Target } from './entity';
import { Goal, MOVE, LOOK, JUMP, FloatGoal, PanicGoal, AvoidEntityGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, LookAtMobGoal, landRandomPos, defaultRandomPosTowards } from './goals';
import type { Offer } from '../trading';

type P3 = [number, number, number];
const AVOID: [string, number][] = [['zombie', 8], ['evoker', 12], ['vindicator', 8], ['vex', 8], ['pillager', 15], ['illusioner', 12], ['zoglin', 10]];

export class WanderingTrader extends Mob {
  trading = false;
  /** UseItemGoal: ticks left drinking what is in its hand */
  drinkTime = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get offers(): Offer[] {
    if (!this.data.offers) {
      // WanderingTrader.updateTrades: what it buys, one rarity, then the common wares
      this.data.offers = [];
      const h = this.world.villagers, r = { nextInt: (n: number) => Math.floor(Math.random() * n), nextFloat: () => Math.fround(Math.random()) };
      if (h) for (const set of ['buying', 'uncommon', 'common']) h.trading.addFromSet(this.data.offers, 'wandering_trader/' + set, 'plains', r);
    }
    return this.data.offers;
  }
  get level(): number { return 1; }
  get xp(): number { return 0; }
  readonly showProgressBar = false;
  /** WanderingTrader.canRestock */
  readonly canRestock = false;
  /** WanderingTrader.rewardTradeXp: a few orbs, and nothing else changes */
  notifyTrade(o: Offer) {
    o.uses++;
    this.ambientSoundTime = -(this.def.ambientInterval ?? 80);
    this.world.giveXp(3 + this.rnd.int(4), this.x, this.y + 0.5, this.z, true);
  }
  notifyTradeUpdated(yes: boolean) {
    const iv = this.def.ambientInterval ?? 80;
    if (this.ambientSoundTime > -iv + 20) { this.ambientSoundTime = -iv; this.playSound(yes ? 'entity.wandering_trader.yes' : 'entity.wandering_trader.no'); }
  }
  tradeSound(): string { return 'entity.wandering_trader.yes'; }
  startTrading() { this.trading = true; this.nav.stop(); }
  stopTrading() { this.trading = false; }
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined {
    if (kind === 'ambient') return this.trading ? 'entity.wandering_trader.trade' : 'entity.wandering_trader.ambient';
    return `entity.wandering_trader.${kind}`;
  }
  /** AbstractVillager / WanderingTrader.removeWhenFarAway: it stays until its time is up */
  despawns(): boolean { return false; }
  tick() {
    super.tick();
    if (!this.alive) return;
    // maybeDespawn: two days, not counted while it trades
    const d = this.data.despawn ?? 0;
    if (d > 0 && !this.trading && --this.data.despawn === 0) this.removed = true;
    if (this.trading && !this.world.villagers?.tradingWith(this as never)) this.stopTrading();
  }
  protected aiStep() {
    // UseItemGoal: the potion or milk in its hand is drunk, and its effect follows
    if (this.drinkTime > 0 && --this.drinkTime === 0 && this.hand) {
      if (this.hand === 'potion') { this.effects.add({ id: 'invisibility', dur: 3600, amp: 0 }); }
      else if (this.hand === 'milk_bucket') this.effects.clear?.();
      this.hand = null;
    }
    super.aiStep();
  }
}

/** UseItemGoal: invisibility when it gets dark and it can be seen, milk when it is light and it is invisible */
class DrinkGoal extends Goal {
  constructor(private t: WanderingTrader, private item: string, private sound: string, private when: () => boolean) { super(); this.flags = MOVE | LOOK | JUMP; }
  canUse() { return this.t.drinkTime <= 0 && this.when(); }
  canContinue() { return this.t.drinkTime > 0; }
  start() {
    const t = this.t; t.hand = this.item; if (this.item === 'potion') t.data.potion = 'invisibility';
    // the potion is drunk in 32 ticks, the milk too (the consumable component)
    t.drinkTime = 32; t.nav.stop(); t.playSound(this.item === 'milk_bucket' ? 'entity.wandering_trader.drink_milk' : 'entity.wandering_trader.drink_potion', 1, 1);
  }
  stop() { const t = this.t; if (t.drinkTime > 0) { t.drinkTime = 0; t.hand = null; } t.playSound(this.sound, 1, 1); }
}
/** TradeWithPlayerGoal and LookAtTradingPlayerGoal */
class TraderTradeGoal extends Goal {
  constructor(private t: WanderingTrader) { super(); this.flags = MOVE | JUMP; }
  // (TradeWithPlayerGoal: on the ground, out of the water, not just hurt (hurtMarked), the player within four blocks; when it
  // stops the trade ends, and the screen with it)
  canUse() { const t = this.t, p = t.world.player; return t.trading && t.alive && !t.inWater && t.onGround && !(t.lastDamageType !== null && t.world.gameTime() - t.lastDamageStamp <= 1) && t.distSq(p.x, p.y, p.z) <= 16; }
  start() { this.t.nav.stop(); }
  stop() { if (this.t.trading) this.t.stopTrading(); }
}
/** LookAtTradingPlayerGoal: LookAtPlayerGoal(8) on the player it trades with, for as long as they trade */
class LookAtTradingPlayerGoal extends Goal {
  private time = 0;
  constructor(private t: WanderingTrader) { super(); this.flags = LOOK; }
  canUse() { return this.t.trading; }
  canContinue() { const t = this.t, p = t.world.player; return p.alive && t.distSq(p.x, p.y, p.z) <= 64 && this.time > 0; }
  start() { this.time = this.delay(40 + this.t.rnd.int(40)); }
  tick() { const p = this.t.world.player; if (p.alive) { this.t.lookCtl.setLookAt(p.x, p.eyeY, p.z); this.time--; } }
}
/** WanderToPositionGoal: back towards where it came to, when more than two blocks from it */
class WanderToPositionGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  constructor(private t: WanderingTrader, private stop2: number, private speed: number) { super(); this.flags = MOVE; }
  private target(): P3 | null { const w = this.t.data.wander as P3 | undefined; return w && (this.t.x - w[0] - 0.5) ** 2 + (this.t.z - w[2] - 0.5) ** 2 > this.stop2 * this.stop2 ? w : null; }
  canUse() { return !!this.target(); }
  canContinue() { return !!this.target() && !this.t.nav.isDone(); }
  start() {
    const w = this.target()!, t = this.t, dx = w[0] + 0.5 - t.x, dz = w[2] + 0.5 - t.z, d = Math.hypot(dx, dz);
    // moveTowards: at most ten blocks at a time
    if (d > 10) { const q = defaultRandomPosTowards(t, 16, 7, w[0] + 0.5, w[1], w[2] + 0.5, Math.PI / 2); if (q) this.pos = q; else { this.pos = [t.x + (dx / d) * 10, t.y, t.z + (dz / d) * 10]; } }
    else this.pos = [w[0] + 0.5, w[1], w[2] + 0.5];
    t.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed);
  }
  stop() { this.t.data.wander = undefined; this.t.nav.stop(); }
}
/** MoveTowardsRestrictionGoal: inside sixteen blocks of its home */
class RestrictionGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  constructor(private t: Mob, private speed: number) { super(); this.flags = MOVE; }
  canUse() {
    const t = this.t, h = t.data.home as P3 | undefined; if (!h || (t.x - h[0]) ** 2 + (t.z - h[2]) ** 2 < 256) return false;
    const q = defaultRandomPosTowards(t, 16, 7, h[0] + 0.5, h[1], h[2] + 0.5, Math.PI / 2); if (!q) return false;
    this.pos = q; return true;
  }
  canContinue() { return !this.t.nav.isDone(); }
  start() { this.t.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); }
}
/** InteractGoal: a long look at a player within three blocks */
class InteractGoal extends LookAtPlayerGoal {}

export function traders(): Record<string, MobDef> {
  return {
    wandering_trader: {
      type: 'wandering_trader', shadow: 0.5, width: 0.6, height: 1.95, eye: 1.62, babyWidth: 0.6, babyHeight: 1.95, babyEye: 1.62, maxHealth: 20, speed: 0.7, category: 'creature', ageable: false, food: '',
      sounds: { ambient: 'entity.wandering_trader.ambient', hurt: 'entity.wandering_trader.hurt', death: 'entity.wandering_trader.death' }, ambientInterval: 80,
      create: (w, d) => new WanderingTrader(w, d),
      goals: (m) => {
        const t = m as WanderingTrader;
        m.goals.add(0, new FloatGoal(m));
        m.goals.add(0, new DrinkGoal(t, 'potion', 'entity.wandering_trader.disappeared', () => !t.world.brightOutside() && !t.effects.has('invisibility')));
        m.goals.add(0, new DrinkGoal(t, 'milk_bucket', 'entity.wandering_trader.reappeared', () => t.world.brightOutside() && t.effects.has('invisibility')));
        m.goals.add(1, new TraderTradeGoal(t));
        for (const [type, d] of AVOID) m.goals.add(1, new AvoidEntityGoal(m, { mob: (o) => o.def.type === type }, d, 0.5, 0.5));
        m.goals.add(1, new PanicGoal(m, 0.5));
        m.goals.add(1, new LookAtTradingPlayerGoal(t));
        m.goals.add(2, new WanderToPositionGoal(t, 2, 0.35));
        m.goals.add(4, new RestrictionGoal(m, 0.35));
        m.goals.add(8, new WaterAvoidingRandomStrollGoal(m, 0.35));
        m.goals.add(9, new InteractGoal(m, 3, 1));
        // (LookAtPlayerGoal with Mob.class: the mobs about, the player being InteractGoal's)
        m.goals.add(10, new LookAtMobGoal(m, () => true, 8));
      },
    },
  };
}

/**
 * TraderLlama: follows its trader (it comes on a lead), defends it, and leaves with it. (A trader llama that is
 * on nobody's lead counts down its own two days.)
 */
/** TraderLlamaDefendWanderingTraderGoal: whoever hurts its trader */
export class DefendTraderGoal extends Goal {
  private stamp = 0;
  constructor(private l: Mob) { super(); this.flags = 8; }
  private trader(): Mob | null { const id = this.l.data.trader as number | undefined; return id === undefined ? null : this.l.world.mobs.find((o) => o.id === id && o.alive) ?? null; }
  canUse() { const t = this.trader(); return !!t && !!t.lastHurtByMob && t.lastHurtByMobStamp !== this.stamp && t.lastHurtByMob.alive && !t.lastHurtByMob.creative; }
  start() { const t = this.trader()!; this.stamp = t.lastHurtByMobStamp; this.l.target = t.lastHurtByMob as Target; }
  canContinue() { const t = this.l.target; return !!t && t.alive && this.l.distSq(t.x, t.y, t.z) < 256; }
  stop() { this.l.target = null; }
}
/** TraderLlama.maybeDespawn: with its trader, or when its own count runs out */
export function traderLlamaTick(m: Mob) {
  if (m.data.tame) return;
  const h = m.leash, t = h && typeof h === 'object' && 'def' in h && h.def.type === 'wandering_trader' && h.alive ? h : null;
  if (t) m.data.trader = t.id;
  // canDespawn: not while someone else holds its lead
  else if (m.leash) return;
  m.data.despawn = t ? (t.data.despawn ?? 1) - 1 : (m.data.despawn ?? 47999) - 1;
  if (m.data.despawn <= 0) m.removed = true;
}

/** WanderingTraderSpawner: the chance and the day's countdown, kept with the world */
export interface TraderSpawnData { delay: number; chance: number; tick: number }
export function traderSpawnTick(d: TraderSpawnData, spawn: () => boolean, enabled: boolean) {
  if (!enabled) return;
  if (--d.tick > 0) return;
  d.tick = 1200;
  d.delay -= 1200;
  if (d.delay > 0) return;
  d.delay = 24000;
  const chance = d.chance;
  d.chance = Math.min(Math.max(chance + 25, 25), 75);
  if (Math.floor(Math.random() * 100) <= chance && spawn()) d.chance = 25;
}
export const randomLand = landRandomPos;
