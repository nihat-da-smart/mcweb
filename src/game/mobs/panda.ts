// Pandas (Panda and its goals): pandas live in jungles and bamboo jungles, each with two genes that make its personality:
// lazy ones lie on their backs and walk slowly, worried ones shun players and monsters and cower in thunderstorms,
// playful ones roll about, weak ones have little health (and their young sneeze), aggressive ones fight back with
// others, brown ones look different. Pandas pick up bamboo and cake, sit down to eat it, and two only breed with bamboo
// growing nearby. Their young sneeze now and then, sometimes a slimeball, startling the grown ones around.
import { F } from '../../shared/stateinfo';
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target } from './entity';
import {
  Goal, MOVE, LOOK, JUMP, reduced, FloatGoal, PanicGoal, BreedGoal, MeleeAttackGoal, TemptGoal, AvoidEntityGoal, RandomLookAroundGoal,
  FollowParentGoal, WaterAvoidingRandomStrollGoal, HurtByTargetGoal, PANIC_ENVIRONMENTAL_CAUSES,
} from './goals';
import { MoveControl } from './nav';
import type { ItemStack } from '../items';

const f = Math.fround, DEG = Math.PI / 180;
/** Panda.Gene: id order, and the recessive ones (brown, weak) that show only when both genes agree */
export const GENES = ['normal', 'lazy', 'worried', 'playful', 'brown', 'weak', 'aggressive'];
const RECESSIVE = new Set(['brown', 'weak']);
/** Panda.Gene.getRandom: lazy, worried, playful and aggressive one in sixteen each, weak four, brown two, normal the rest */
export function randomGene(m: Mob): string {
  const n = m.rnd.int(16);
  return n === 0 ? 'lazy' : n === 1 ? 'worried' : n === 2 ? 'playful' : n === 4 ? 'aggressive' : n < 9 ? 'weak' : n < 11 ? 'brown' : 'normal';
}
/** Gene.getVariantFromGenes */
const variantOf = (main: string, hidden: string) => (RECESSIVE.has(main) ? (main === hidden ? main : 'normal') : main);

export class Panda extends Mob {
  // the eased amounts of sitting, lying on its back and rolling (the renderer's poses)
  sitAmount = 0; sitAmountO = 0; onBackAmount = 0; onBackAmountO = 0; rollAmount = 0; rollAmountO = 0;
  rollCounter = 0; private rollDelta = [0, 0];
  /** PandaHurtByTargetGoal: it got bamboo, or it bit back (it then lets the attacker be) */
  gotBamboo = false; didBite = false;
  /** (set while the goals are made, in the constructor) */
  declare lookGoal: PandaLookAtPlayerGoal;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new PandaMoveControl(this);
  }
  get mainGene(): string { return this.data.mainGene ?? 'normal'; }
  get hiddenGene(): string { return this.data.hiddenGene ?? 'normal'; }
  /** Panda.getVariant: what its genes make it */
  get variant(): string { return variantOf(this.mainGene, this.hiddenGene); }
  get lazy(): boolean { return this.variant === 'lazy'; }
  get worried(): boolean { return this.variant === 'worried'; }
  get playful(): boolean { return this.variant === 'playful'; }
  get weak(): boolean { return this.variant === 'weak'; }
  get aggressiveGene(): boolean { return this.variant === 'aggressive'; }
  /** Panda.setAttributes: a weak panda has half the health, a lazy one walks at half the pace */
  get kindHealth(): number { return this.weak ? 10 : 20; }
  get kindSpeed(): number { return this.lazy ? f(0.07) : this.def.speed; }
  // the synched flags and counters (not saved: only the genes are)
  private flags = 0; eatCounter = 0; sneezeCounter = 0; unhappy = 0;
  private flag(bit: number, v: boolean) { this.flags = v ? this.flags | bit : this.flags & ~bit; }
  get sneezing(): boolean { return (this.flags & 2) !== 0; } sneeze(v: boolean) { this.flag(2, v); if (!v) this.sneezeCounter = 0; }
  get rolling(): boolean { return (this.flags & 4) !== 0; } roll(v: boolean) { this.flag(4, v); }
  get sitting(): boolean { return (this.flags & 8) !== 0; } sit(v: boolean) { this.flag(8, v); }
  get onBack(): boolean { return (this.flags & 16) !== 0; } setOnBack(v: boolean) { this.flag(16, v); }
  get eating(): boolean { return this.eatCounter > 0; } eat(v: boolean) { this.eatCounter = v ? 1 : 0; }
  /** Panda.isScared: a worried panda in a thunderstorm */
  get scared(): boolean { return this.worried && this.world.thundering(); }
  /** Panda.canPerformAction: not lying, cowering, eating, rolling or sitting */
  canPerformAction(): boolean { return !this.onBack && !this.scared && !this.eating && !this.rolling && !this.sitting; }
  // ---------------- genes
  finalizeSpawn() { this.data.mainGene = randomGene(this); this.data.hiddenGene = randomGene(this); this.health = this.maxHealth; }
  /** Panda.setGeneFromParents: one gene from each parent (which of a parent's two at random), one time in 32 a new one */
  setGeneFromParents(a: Panda, b: Panda) {
    const one = (p: Panda) => (this.rnd.int(2) === 0 ? p.mainGene : p.hiddenGene);
    if (this.rnd.int(2) === 0) { this.data.mainGene = one(a); this.data.hiddenGene = one(b); } else { this.data.mainGene = one(b); this.data.hiddenGene = one(a); }
    if (this.rnd.int(32) === 0) this.data.mainGene = randomGene(this);
    if (this.rnd.int(32) === 0) this.data.hiddenGene = randomGene(this);
    this.health = this.maxHealth;
  }
  // ---------------- ticking
  tick() {
    super.tick();
    if (this.removed) return;
    // a worried panda sits in a thunderstorm (out of water), and gets up after it unless it eats
    if (this.worried) { if (this.world.thundering() && !this.inWater) { this.sit(true); this.eat(false); } else if (!this.eating) this.sit(false); }
    if (!this.target) { this.gotBamboo = false; this.didBite = false; }
    if (this.unhappy > 0) {
      if (this.target) this.lookAt(this.target, 90, 90);
      if (this.unhappy === 29 || this.unhappy === 14) this.playSound('entity.panda.cant_breed', 1, 1);
      this.unhappy--;
    }
    if (this.sneezing) {
      this.sneezeCounter++;
      if (this.sneezeCounter > 20) { this.sneeze(false); this.afterSneeze(); }
      else if (this.sneezeCounter === 1) this.playSound('entity.panda.pre_sneeze', 1, 1);
    }
    if (this.rolling) this.handleRoll(); else this.rollCounter = 0;
    if (this.sitting) this.xRot = 0;
    this.sitAmountO = this.sitAmount; this.sitAmount = this.sitting ? Math.min(1, f(this.sitAmount + 0.15)) : Math.max(0, f(this.sitAmount - 0.19));
    this.handleEating();
    this.onBackAmountO = this.onBackAmount; this.onBackAmount = this.onBack ? Math.min(1, f(this.onBackAmount + 0.15)) : Math.max(0, f(this.onBackAmount - 0.19));
    this.rollAmountO = this.rollAmount; this.rollAmount = this.rolling ? Math.min(1, f(this.rollAmount + 0.15)) : Math.max(0, f(this.rollAmount - 0.19));
  }
  /** Panda.handleEating: a sitting panda with something in its paws starts eating now and then; after four seconds or so it is done */
  private handleEating() {
    if (!this.eating && this.sitting && !this.scared && this.hand && this.rnd.int(80) === 1) this.eat(true);
    else if (!this.hand || !this.sitting) this.eat(false);
    if (!this.eating) return;
    if (this.eatCounter % 5 === 0) {
      this.playSound('entity.panda.eat', 0.5 + 0.5 * this.rnd.int(2), (this.rnd.float() - this.rnd.float()) * 0.2 + 1);
      if (this.hand) {
        const yr = -this.yBodyRot * DEG;
        for (let i = 0; i < 6; i++) {
          const px = (this.rnd.float() - 0.5) * 0.8, pz = 1 + (this.rnd.float() - 0.5) * 0.4, py = -this.rnd.float() * 0.6 - 0.3;
          this.world.itemCrumb(this.hand, this.x + px * Math.cos(yr) + pz * Math.sin(yr), this.eyeY + 1 + py, this.z - px * Math.sin(yr) + pz * Math.cos(yr));
        }
      }
    }
    if (this.eatCounter > 80 && this.rnd.int(20) === 1) {
      // bamboo and cake are eaten up; anything else is put down when it gets up
      if (this.eatCounter > 100 && this.hand && this.world.inTag(this.hand, 'panda_eats_from_ground')) { this.setHeld(null); this.gameEvent('eat'); this.sit(false); }
      this.eat(false);
      return;
    }
    this.eatCounter++;
  }
  /** what it holds in its paws (the main hand) */
  heldStack(): ItemStack | null { return this.hand ? (this.data.handStack as ItemStack | undefined) ?? { id: this.hand, count: 1 } : null; }
  setHeld(st: ItemStack | null, kept = false) {
    this.hand = st ? st.id : null; this.data.handStack = st ? { ...st } : undefined;
    const drops = (this.data.gearDrop ??= [false, false, false, false, false, false]) as boolean[]; drops[4] = !!st && kept;
  }
  /** Panda.handleRoll: a roll forwards with a hop at its start and three more bumps, 32 ticks */
  private handleRoll() {
    this.rollCounter++;
    if (this.rollCounter > 32) { this.roll(false); return; }
    if (this.rollCounter === 1) {
      const a = this.yRot * DEG, k = this.baby ? f(0.1) : f(0.2);
      this.rollDelta = [this.vx + -Math.sin(a) * k, this.vz + Math.cos(a) * k];
      this.vx = this.rollDelta[0]; this.vy = 0.27; this.vz = this.rollDelta[1];
    } else if (this.rollCounter !== 7 && this.rollCounter !== 15 && this.rollCounter !== 23) { this.vx = this.rollDelta[0]; this.vz = this.rollDelta[1]; }
    else { this.vx = 0; this.vy = this.onGround ? 0.27 : this.vy; this.vz = 0; }
  }
  /** Panda.afterSneeze: the sneeze itself, the grown pandas around jump, and one time in 700 a slimeball */
  private afterSneeze() {
    const w = this.world, br = this.yBodyRot * DEG, r = (this.width + 1) * 0.5;
    w.particle('sneeze', this.x - r * Math.sin(br), this.eyeY - 0.1, this.z + r * Math.cos(br), this.vx, 0, this.vz);
    this.playSound('entity.panda.sneeze', 1, 1);
    const b = this.box();
    for (const o of w.mobs) {
      if (!(o instanceof Panda) || o.baby || !o.onGround || o.inWater || !o.canPerformAction()) continue;
      const q = o.box(); if (!(q[3] > b[0] - 10 && q[0] < b[3] + 10 && q[4] > b[1] - 10 && q[1] < b[4] + 10 && q[5] > b[2] - 10 && q[2] < b[5] + 10)) continue;
      o.jumpFromGround();
    }
    if (w.rule('mobDrops')) for (const s of w.loot('gameplay/panda_sneeze', this)) w.spawnItem(this.x, this.y, this.z, s);
  }
  protected aiStep() {
    super.aiStep();
    // Mob.aiStep with canPickUpLoot (every panda: it is made grown, then young) and Panda.pickUpItem: bamboo and cake into
    // its empty paws, the whole stack, which it then always drops
    if (this.alive && !this.hand && this.world.mobGriefing()) {
      const b = this.box(), h = this.world.villagers;
      for (const it of h?.items([b[0] - 1, b[1], b[2] - 1, b[3] + 1, b[4], b[5] + 1]) ?? []) {
        if (it.gone || it.stack.count <= 0 || !this.world.inTag(it.stack.id, 'panda_eats_from_ground')) continue;
        this.setHeld({ ...it.stack }, true); it.take(it.stack.count, this);
        break;
      }
    }
  }
  /** Panda.tryToSit: out of the water it stops and sits */
  tryToSit() { if (!this.inWater) { this.zza = 0; this.nav.stop(); this.sit(true); } }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean { this.sit(false); return super.hurt(type, amount, src); }
  attackTarget(t: Target): boolean { if (!this.aggressiveGene) this.didBite = true; return super.attackTarget(t); }
  /** Panda.mobInteract: frightened it does nothing, lying it gets up; bamboo grows a young one, makes a grown one fall in love, or else it sits down and eats it */
  interactWith(item: ItemStack | null, creative: boolean): 'consume' | 'kept' | 'pass' {
    if (this.scared) return 'pass';
    if (this.onBack) { this.setOnBack(false); return 'kept'; }
    if (!item || !this.world.inTag(item.id, 'panda_food')) return 'pass';
    if (this.target) this.gotBamboo = true;
    if (this.baby && !this.data.ageLocked) {
      // AgeableMob.ageUp(-age / 20 * 0.1 seconds)
      const secs = Math.trunc(Math.trunc(-this.age / 20) * f(0.1)); this.age = Math.min(0, this.age + secs * 20);
      if (this.age === 0) { this.age = this.forcedAge; this.ageBoundaryReached(); }
      return 'consume';
    }
    if (this.baby) return 'pass';
    if (this.age === 0 && this.canFallInLove()) {
      this.inLove = 600;
      for (let i = 0; i < 7; i++) this.world.particle('heart', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.5, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
      return 'consume';
    }
    if (this.sitting || this.inWater) return 'pass';
    this.tryToSit(); this.eat(true);
    const cur = this.heldStack(); if (cur && !creative) this.world.spawnItem(this.x, this.y, this.z, cur);
    this.setHeld({ id: item.id, count: 1 });
    return 'consume';
  }
}
/** Panda.PandaMoveControl: it only moves while it is free to */
class PandaMoveControl extends MoveControl {
  constructor(private panda: Panda) { super(panda); }
  tick() { if (this.panda.canPerformAction()) super.tick(); }
}
/** Panda.PandaPanicGoal: from fire and the like only, and not once it sits */
class PandaPanicGoal extends PanicGoal {
  constructor(private panda: Panda, speed: number) { super(panda, speed, PANIC_ENVIRONMENTAL_CAUSES); }
  canContinue() { if (this.panda.sitting) { this.panda.nav.stop(); return false; } return super.canContinue(); }
}
/** Panda.PandaBreedGoal: two only breed with bamboo growing within eight blocks; without it, it is unhappy and looks to you */
class PandaBreedGoal extends BreedGoal {
  private unhappyCooldown = 0;
  constructor(private panda: Panda, speed: number) { super(panda, speed); }
  canUse() {
    const p = this.panda;
    if (!super.canUse() || p.unhappy !== 0) return false;
    if (this.bambooNearby()) return true;
    if (this.unhappyCooldown <= p.tickCount) {
      p.unhappy = 32; this.unhappyCooldown = p.tickCount + 600;
      // (BREED_TARGETING: the nearest player within eight blocks in sight)
      const pl = p.world.player; if (pl.alive && p.distSq(pl.x, pl.y, pl.z) <= 64 && p.canSee(pl.x, pl.eyeY, pl.z)) p.lookGoal.setTarget(pl);
    }
    return false;
  }
  /** canFindBamboo: rings of growing size around it, up to two blocks up */
  private bambooNearby(): boolean {
    const p = this.panda, w = p.world, bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
    for (let yo = 0; yo < 3; yo++) for (let r = 0; r < 8; r++) for (let x = 0; x <= r; x = x > 0 ? -x : 1 - x) for (let z = x < r && x > -r ? r : 0; z <= r; z = z > 0 ? -z : 1 - z) {
      if (w.blocks.name(w.getState(bx + x, by + yo, bz + z)) === 'bamboo') return true;
    }
    return false;
  }
}
/** Panda.PandaAttackGoal: only while it is free to */
class PandaAttackGoal extends MeleeAttackGoal {
  constructor(private panda: Panda, speed: number, follow: boolean) { super(panda, speed, follow); }
  canUse() { return this.panda.canPerformAction() && super.canUse(); }
}
/** Panda.PandaAvoidGoal: a worried panda keeps away from players and monsters */
class PandaAvoidGoal extends AvoidEntityGoal {
  constructor(private panda: Panda, pick: { player?: boolean; mob?: (o: Mob) => boolean }, dist: number) { super(panda, pick, dist, 2, 2); }
  canUse() { return this.panda.worried && this.panda.canPerformAction() && super.canUse(); }
}
/** Panda.PandaSitGoal: with bamboo or cake in its paws (or one lying about) it sits down for a while, else it goes for it */
class PandaSitGoal extends Goal {
  private cooldown = 0;
  constructor(private panda: Panda) { super(); this.flags = MOVE; }
  private food(r: number) {
    const p = this.panda, b = p.box(), h = p.world.villagers;
    return (h?.items([b[0] - r, b[1] - r, b[2] - r, b[3] + r, b[4] + r, b[5] + r]) ?? []).filter((it) => !it.gone && p.world.inTag(it.stack.id, 'panda_eats_from_ground'));
  }
  canUse() {
    const p = this.panda;
    if (this.cooldown > p.tickCount || p.baby || p.inWater || !p.canPerformAction() || p.unhappy > 0) return false;
    return !!p.hand || this.food(6).length > 0;
  }
  canContinue() { const p = this.panda; return !p.inWater && (p.lazy || p.rnd.int(reduced(600)) !== 1) ? p.rnd.int(reduced(2000)) !== 1 : false; }
  tick() { const p = this.panda; if (!p.sitting && p.hand) p.tryToSit(); }
  start() {
    const p = this.panda;
    if (!p.hand) { const it = this.food(8)[0]; if (it) p.nav.moveTo(it.x, it.y, it.z, 1.2); }
    else p.tryToSit();
    this.cooldown = 0;
  }
  stop() {
    const p = this.panda, st = p.heldStack();
    if (st) {
      p.world.spawnItem(p.x, p.y, p.z, st); p.setHeld(null);
      const secs = p.lazy ? p.rnd.int(50) + 10 : p.rnd.int(150) + 10;
      this.cooldown = p.tickCount + secs * 20;
    }
    p.sit(false);
  }
}
/** Panda.PandaLieOnBackGoal: a lazy panda now and then rolls onto its back for a while */
class PandaLieOnBackGoal extends Goal {
  private cooldown = 0;
  constructor(private panda: Panda) { super(); }
  canUse() { const p = this.panda; return this.cooldown < p.tickCount && p.lazy && p.canPerformAction() && p.rnd.int(reduced(400)) === 1; }
  canContinue() { const p = this.panda; return !p.inWater && (p.lazy || p.rnd.int(reduced(600)) !== 1) ? p.rnd.int(reduced(2000)) !== 1 : false; }
  start() { this.panda.setOnBack(true); this.cooldown = 0; }
  stop() { this.panda.setOnBack(false); this.cooldown = this.panda.tickCount + 200; }
}
/** Panda.PandaSneezeGoal: a young one sneezes now and then, a weak one more often */
class PandaSneezeGoal extends Goal {
  constructor(private panda: Panda) { super(); }
  canUse() {
    const p = this.panda; if (!p.baby || !p.canPerformAction()) return false;
    return p.weak && p.rnd.int(reduced(500)) === 1 ? true : p.rnd.int(reduced(6000)) === 1;
  }
  canContinue() { return false; }
  start() { this.panda.sneeze(true); }
}
/** Panda.PandaLookAtPlayerGoal: at the nearest player (or the one it was told to look at), while it is free to */
export class PandaLookAtPlayerGoal extends Goal {
  private lookAt: Target | null = null; private time = 0;
  constructor(private panda: Panda, private dist: number) { super(); this.flags = LOOK; }
  setTarget(t: Target) { this.lookAt = t; }
  canUse() {
    const p = this.panda;
    if (p.rnd.float() >= 0.02) return false;
    if (!this.lookAt) { const pl = p.world.player; if (pl.alive && p.distSq(pl.x, pl.y, pl.z) <= this.dist * this.dist && p.canSee(pl.x, pl.eyeY, pl.z)) this.lookAt = pl; }
    return p.canPerformAction() && !!this.lookAt;
  }
  canContinue() { const t = this.lookAt, p = this.panda; return !!t && t.alive && p.distSq(t.x, t.y, t.z) <= this.dist * this.dist && this.time > 0; }
  start() { this.time = this.delay(40 + this.panda.rnd.int(40)); }
  stop() { this.lookAt = null; }
  tick() { const t = this.lookAt; if (t && t.alive) { this.panda.lookCtl.setLookAt(t.x, t.eyeY, t.z); this.time--; } }
}
/** Panda.PandaRollGoal: a young or playful panda on the ground rolls forwards, at once at an edge, else now and then */
class PandaRollGoal extends Goal {
  constructor(private panda: Panda) { super(); this.flags = MOVE | LOOK | JUMP; }
  canUse() {
    const p = this.panda;
    if (!((p.baby || p.playful) && p.onGround) || !p.canPerformAction()) return false;
    const a = p.yRot * DEG, xd = -Math.sin(a), zd = Math.cos(a), xs = Math.abs(xd) > 0.5 ? Math.sign(xd) : 0, zs = Math.abs(zd) > 0.5 ? Math.sign(zd) : 0;
    const w = p.world;
    if (w.info.flags[w.getState(Math.floor(p.x) + xs, Math.floor(p.y) - 1, Math.floor(p.z) + zs)] & F.AIR) return true;
    return p.playful && p.rnd.int(reduced(60)) === 1 ? true : p.rnd.int(reduced(500)) === 1;
  }
  canContinue() { return false; }
  interruptable() { return false; }
  start() { this.panda.roll(true); }
}
/** Panda.PandaHurtByTargetGoal: the others that come along are the aggressive ones; it lets go once it got bamboo or bit back */
class PandaHurtByTargetGoal extends HurtByTargetGoal {
  constructor(private panda: Panda) { super(panda, true); }
  canContinue() { const p = this.panda; if (p.gotBamboo || p.didBite) { p.target = null; return false; } return super.canContinue(); }
  protected alertOther(o: Mob, t: Target) { if (o instanceof Panda && o.aggressiveGene) o.target = t; }
}

export function panda(): MobDef {
  return {
    type: 'panda', width: 1.3, height: 1.25, eye: Math.fround(1.25 * 0.85), babyWidth: 0.65, babyHeight: 0.625, babyEye: 0.28125,
    maxHealth: 20, speed: Math.fround(0.15), attackDamage: 6, shadow: 0.9, food: 'panda_food',
    sounds: { ambient: 'entity.panda.ambient', hurt: 'entity.panda.hurt', death: 'entity.panda.death', step: 'entity.panda.step' },
    // Panda.playAttackSound
    onHit: (m) => m.playSound('entity.panda.bite', 1, 1),
    // Panda.getAmbientSound: its personality's voice
    sound: (m, kind) => (kind === 'ambient' ? ((m as Panda).aggressiveGene ? 'entity.panda.aggressive_ambient' : (m as Panda).worried ? 'entity.panda.worried_ambient' : 'entity.panda.ambient') : `entity.panda.${kind}`),
    create: (w, d) => new Panda(w, d),
    // Panda.finalizeSpawn: two random genes; a group's later members are young one time in five
    babyChance: 0.2,
    finalize: (m) => (m as Panda).finalizeSpawn(),
    breed: (child, a, b) => (child as Panda).setGeneFromParents(a as Panda, b as Panda),
    goals: (m) => {
      const p = m as Panda;
      m.goals.add(0, new FloatGoal(m)); m.goals.add(2, new PandaPanicGoal(p, 2)); m.goals.add(2, new PandaBreedGoal(p, 1));
      m.goals.add(3, new PandaAttackGoal(p, 1.2, true)); m.goals.add(4, new TemptGoal(m, 1, 'panda_food'));
      m.goals.add(6, new PandaAvoidGoal(p, { player: true }, 8)); m.goals.add(6, new PandaAvoidGoal(p, { mob: (o) => !!o.def.monster }, 4));
      m.goals.add(7, new PandaSitGoal(p)); m.goals.add(8, new PandaLieOnBackGoal(p)); m.goals.add(8, new PandaSneezeGoal(p));
      p.lookGoal = new PandaLookAtPlayerGoal(p, 6); m.goals.add(9, p.lookGoal); m.goals.add(10, new RandomLookAroundGoal(m));
      m.goals.add(12, new PandaRollGoal(p)); m.goals.add(13, new FollowParentGoal(m, 1.25)); m.goals.add(14, new WaterAvoidingRandomStrollGoal(m, 1));
      m.targets.add(1, new PandaHurtByTargetGoal(p));
    },
  };
}
