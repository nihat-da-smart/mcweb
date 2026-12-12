// Silverfish: hides in infested stone, comes out when that is broken, calls the others out of their blocks when it is hurt,
// and slips back into stone when it has nothing to do. The endermite: what an ender pearl's landing sometimes leaves.
import { Mob, MobDef, MobWorld, HurtSource } from './entity';
import { Goal, MOVE, FloatGoal, MeleeAttackGoal, RandomStrollGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, PlayerTargetGoal, ClimbOnTopOfPowderSnowGoal } from './goals';

/** InfestedBlock.isCompatibleHostBlock: the blocks that have an infested twin */
export const HOSTS = ['stone', 'cobblestone', 'stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks', 'deepslate'];
const DIRS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
export class Silverfish extends Mob {
  friends = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  /** Silverfish.getWalkTargetValue: a host block underfoot is the place to be */
  walkTargetValue(x: number, y: number, z: number): number { return HOSTS.includes(this.world.blocks.name(this.world.getState(x, y - 1, z))) ? 10 : super.walkTargetValue(x, y, z); }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (this.alive && (src?.by || type === 'magic' || type === 'explosion' || type === 'player_explosion') && this.friends === 0) this.friends = 10;
    return super.hurt(type, amount, src);
  }
  tick() { this.yBodyRot = this.yRot; super.tick(); }
}
/** SilverfishWakeUpFriendsGoal: ten ticks after a hurt, the infested blocks around break open (half the time it stops after each) */
class WakeUpFriends extends Goal {
  constructor(private m: Silverfish, private open: (x: number, y: number, z: number) => boolean) { super(); }
  canUse() { return this.m.friends > 0; }
  tick() {
    const m = this.m; if (--m.friends > 0) return;
    const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    for (let dy = 0; dy <= 5 && dy >= -5; dy = (dy <= 0 ? 1 : 0) - dy) for (let dx = 0; dx <= 10 && dx >= -10; dx = (dx <= 0 ? 1 : 0) - dx) for (let dz = 0; dz <= 10 && dz >= -10; dz = (dz <= 0 ? 1 : 0) - dz) {
      if (this.open(bx + dx, by + dy, bz + dz) && m.rnd.int(2) === 0) return;
    }
  }
}
/** SilverfishMergeWithStoneGoal: a random stroll, or into the host block beside it */
class MergeWithStone extends RandomStrollGoal {
  private merge = false; private dir = 0;
  constructor(m: Mob, private hide: (m: Mob, x: number, y: number, z: number) => boolean) { super(m, 1, 10); this.flags = MOVE; }
  canUse() {
    const m = this.mob;
    if (m.target || !m.nav.isDone()) return false;
    if (m.world.mobGriefing() && m.rnd.int(5) === 0) {
      this.dir = m.rnd.int(6); const d = DIRS[this.dir];
      if (HOSTS.includes(m.world.blocks.name(m.world.getState(Math.floor(m.x) + d[0], Math.floor(m.y + 0.5) + d[1], Math.floor(m.z) + d[2])))) { this.merge = true; return true; }
    }
    this.merge = false; return super.canUse();
  }
  canContinue() { return this.merge ? false : super.canContinue(); }
  start() {
    if (!this.merge) { super.start(); return; }
    const m = this.mob, d = DIRS[this.dir];
    this.hide(m, Math.floor(m.x) + d[0], Math.floor(m.y + 0.5) + d[1], Math.floor(m.z) + d[2]);
  }
}
export interface SilverfishHooks { open(x: number, y: number, z: number): boolean; hide(m: Mob, x: number, y: number, z: number): boolean; }
export function silverfish(h: SilverfishHooks): MobDef {
  return {
    type: 'silverfish', width: 0.4, height: 0.3, eye: 0.13, babyWidth: 0.4, babyHeight: 0.3, babyEye: 0.13, maxHealth: 8, speed: 0.25, monster: true, attackDamage: 1, xp: 5, shadow: 0.3, food: '',
    // (Silverfish.getMovementEmission: events only, so its step sound never plays)
    quiet: true,
    create: (w, d) => new Silverfish(w, d),
    sounds: { ambient: 'entity.silverfish.ambient', hurt: 'entity.silverfish.hurt', death: 'entity.silverfish.death', step: 'entity.silverfish.step' },
    // Silverfish.checkSilverfishSpawnRules: any light, and no player within five blocks
    spawnRule: (c) => c.monsterGround() && !c.playerWithin(5),
    goals: (m) => {
      const s = m as Silverfish;
      m.goals.add(1, new FloatGoal(m)); m.goals.add(1, new ClimbOnTopOfPowderSnowGoal(m)); m.goals.add(3, new WakeUpFriends(s, h.open)); m.goals.add(4, new MeleeAttackGoal(m, 1, false)); m.goals.add(5, new MergeWithStone(m, h.hide));
      m.targets.add(1, new HurtByTargetGoal(m, true)); m.targets.add(2, new PlayerTargetGoal(m));
    },
  };
}

/** Endermite: portal sparks all about it, and two minutes to live unless something has made it stay (a name, say) */
export class Endermite extends Mob {
  tick() { this.yBodyRot = this.yRot; super.tick(); }
  protected aiStep() {
    const w = this.world;
    for (let i = 0; i < 2; i++) w.particle('portal', this.x + (2 * this.rnd.double() - 1) * this.width * 0.5, this.y + this.height * this.rnd.double(), this.z + (2 * this.rnd.double() - 1) * this.width * 0.5, (this.rnd.double() - 0.5) * 2, -this.rnd.double(), (this.rnd.double() - 0.5) * 2);
    if (!this.data.persistent) this.data.life = (this.data.life ?? 0) + 1;
    if ((this.data.life ?? 0) >= 2400) { this.removed = true; return; }
    super.aiStep();
  }
}
export function endermite(): MobDef {
  return {
    type: 'endermite', width: 0.4, height: 0.3, eye: 0.13, babyWidth: 0.4, babyHeight: 0.3, babyEye: 0.13, maxHealth: 8, speed: 0.25, monster: true, attackDamage: 2, xp: 3, shadow: 0.3, food: '',
    // (Endermite.getMovementEmission: events only, so its step sound never plays)
    quiet: true,
    create: (w, d) => new Endermite(w, d),
    sounds: { ambient: 'entity.endermite.ambient', hurt: 'entity.endermite.hurt', death: 'entity.endermite.death', step: 'entity.endermite.step' },
    // Endermite.checkEndermiteSpawnRules: any light, and no player within five blocks (but a spawner puts one anywhere)
    spawnRule: (c) => c.monsterGround() && !c.playerWithin(5),
    goals: (m) => {
      m.goals.add(1, new FloatGoal(m)); m.goals.add(1, new ClimbOnTopOfPowderSnowGoal(m)); m.goals.add(2, new MeleeAttackGoal(m, 1, false)); m.goals.add(3, new WaterAvoidingRandomStrollGoal(m, 1));
      m.goals.add(7, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m));
      m.targets.add(1, new HurtByTargetGoal(m, true)); m.targets.add(2, new PlayerTargetGoal(m));
    },
  };
}
