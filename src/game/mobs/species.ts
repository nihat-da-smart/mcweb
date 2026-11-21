// The farm animals: Pig, Cow, Sheep and Chicken with their attributes, goals, sounds and what the renderer needs.
import type { Mob, MobDef } from './entity';
import { Goal, MOVE, LOOK, JUMP, FloatGoal, PanicGoal, BreedGoal, TemptGoal, FollowParentGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal } from './goals';

/** EatBlockGoal: sheep graze, which regrows their wool and turns the grass block to dirt */
class EatBlockGoal extends Goal {
  constructor(private mob: Mob, private eat: (x: number, y: number, z: number, grassBlock: boolean) => void) { super(); this.flags = MOVE | LOOK | JUMP; }
  private edible(x: number, y: number, z: number): boolean { const w = this.mob.world, n = w.blocks.name(w.getState(x, y, z)); return n === 'short_grass' || n === 'fern'; }
  canUse() {
    const m = this.mob, w = m.world;
    if (m.rnd.int(this.delay(m.baby ? 50 : 1000)) !== 0) return false;
    const x = Math.floor(m.x), y = Math.floor(m.y), z = Math.floor(m.z);
    return this.edible(x, y, z) || w.blocks.name(w.getState(x, y - 1, z)) === 'grass_block';
  }
  start() { this.mob.data.eat = this.delay(40); this.mob.data.eatAnim = 40; this.mob.nav.stop(); }
  stop() { this.mob.data.eat = 0; }
  canContinue() { return this.mob.data.eat > 0; }
  tick() {
    const m = this.mob, w = m.world;
    m.data.eat = Math.max(0, m.data.eat - 1);
    if (m.data.eat !== this.delay(4)) return;
    const x = Math.floor(m.x), y = Math.floor(m.y), z = Math.floor(m.z);
    if (this.edible(x, y, z)) this.eat(x, y, z, false);
    else if (w.blocks.name(w.getState(x, y - 1, z)) === 'grass_block') this.eat(x, y - 1, z, true);
    else return;
    // Sheep.ate: the wool is back, lambs grow a minute older
    m.data.sheared = false;
    if (m.age < 0) m.age = Math.min(0, m.age + 60 * 20);
  }
}

const sounds = (name: string) => ({ ambient: `entity.${name}.ambient`, hurt: `entity.${name}.hurt`, death: `entity.${name}.death`, step: `entity.${name}.step` });
export interface SpeciesHooks {
  /** a sheep ate the block at a position (the plant itself, or the grass block below it) */
  eatBlock(x: number, y: number, z: number, grassBlock: boolean): void;
}
export function species(h: SpeciesHooks): Record<string, MobDef> {
  return {
    pig: {
      type: 'pig', width: 0.9, height: 0.9, eye: 0.9 * 0.85, babyWidth: 0.45, babyHeight: 0.45, babyEye: 0.45 * 0.85, maxHealth: 10, speed: 0.25, sounds: sounds('pig'), food: 'pig_food',
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 1.25)); m.goals.add(3, new BreedGoal(m, 1.0)); m.goals.add(4, new TemptGoal(m, 1.2, 'pig_food'));
        m.goals.add(5, new FollowParentGoal(m, 1.1)); m.goals.add(6, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(7, new LookAtPlayerGoal(m, 6)); m.goals.add(8, new RandomLookAroundGoal(m));
      },
    },
    cow: {
      type: 'cow', width: 0.9, height: 1.4, eye: 1.3, babyWidth: 0.45, babyHeight: 0.7, babyEye: 0.665, maxHealth: 10, speed: 0.2, soundVolume: 0.4, sounds: sounds('cow'), food: 'cow_food',
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 2.0)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(3, new TemptGoal(m, 1.25, 'cow_food'));
        m.goals.add(4, new FollowParentGoal(m, 1.25)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(6, new LookAtPlayerGoal(m, 6)); m.goals.add(7, new RandomLookAroundGoal(m));
      },
    },
    sheep: {
      type: 'sheep', width: 0.9, height: 1.3, eye: 1.235, babyWidth: 0.45, babyHeight: 0.65, babyEye: 0.6175, maxHealth: 8, speed: 0.23, sounds: sounds('sheep'), food: 'sheep_food',
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 1.25)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(3, new TemptGoal(m, 1.1, 'sheep_food'));
        m.goals.add(4, new FollowParentGoal(m, 1.1)); m.goals.add(5, new EatBlockGoal(m, h.eatBlock)); m.goals.add(6, new WaterAvoidingRandomStrollGoal(m, 1.0));
        m.goals.add(7, new LookAtPlayerGoal(m, 6)); m.goals.add(8, new RandomLookAroundGoal(m));
      },
      // the head stays down for the 40 ticks of the eating animation
      aiStep: (m) => { if (m.data.eatAnim > 0) m.data.eatAnim--; },
    },
    chicken: {
      type: 'chicken', width: 0.4, height: 0.7, eye: 0.644, babyWidth: 0.3, babyHeight: 0.4, babyEye: 0.4 * 0.85, maxHealth: 4, speed: 0.25, fallImmune: true, sounds: sounds('chicken'), food: 'chicken_food',
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 1.4)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(3, new TemptGoal(m, 1.0, 'chicken_food'));
        m.goals.add(4, new FollowParentGoal(m, 1.1)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(6, new LookAtPlayerGoal(m, 6)); m.goals.add(7, new RandomLookAroundGoal(m));
      },
      // Chicken.aiStep: the wings flap while it is in the air, it falls slowly, and now and then it lays an egg
      aiStep: (m) => {
        const d = m.data;
        d.oFlap = d.flap ?? 0; d.oFlapSpeed = d.flapSpeed ?? 0;
        d.flapSpeed = Math.min(Math.max((d.flapSpeed ?? 0) + (m.onGround ? -1 : 4) * 0.3, 0), 1);
        if (!m.onGround && (d.flapping ?? 1) < 1) d.flapping = 1;
        d.flapping = (d.flapping ?? 1) * 0.9;
        if (!m.onGround && m.vy < 0) m.vy *= 0.6;
        d.flap = (d.flap ?? 0) + d.flapping * 2;
        if (m.alive && !m.baby) {
          if (d.eggTime === undefined) d.eggTime = m.rnd.int(6000) + 6000;
          if (--d.eggTime <= 0) {
            for (const s of m.world.loot('gameplay/chicken_lay', m)) m.world.spawnItem(m.x, m.y, m.z, s);
            m.playSound('entity.chicken.egg', 1, (m.rnd.float() - m.rnd.float()) * 0.2 + 1);
            d.eggTime = m.rnd.int(6000) + 6000;
          }
        }
      },
    },
  };
}
// DyeColor ids of the sheep colours that spawn naturally (SheepColorSpawnRules): [color, weight] by climate
export const SHEEP_COLORS: Record<string, [string, number][]> = {
  temperate: [['black', 5], ['gray', 5], ['light_gray', 5], ['brown', 3], ['white', 82]],
  warm: [['gray', 5], ['light_gray', 5], ['white', 5], ['black', 3], ['brown', 82]],
  cold: [['light_gray', 5], ['gray', 5], ['white', 5], ['brown', 3], ['black', 82]],
};
