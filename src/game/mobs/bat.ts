// Bat (AmbientCreature): hangs upside down under solid blocks until a player comes near, then flutters about at random.
import { Mob, MobDef, MobWorld, HurtSource } from './entity';

export class Bat extends Mob {
  private tx = 0; private ty = 0; private tz = 0; private hasTarget = false;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.data.resting ??= true; }
  get resting(): boolean { return !!this.data.resting; }
  set resting(v: boolean) { this.data.resting = v; }
  voicePitch(): number { return super.voicePitch() * 0.95; }
  tick() {
    super.tick();
    if (this.removed) return;
    if (this.resting) { this.vx = this.vy = this.vz = 0; this.y = Math.floor(this.y) + 1 - this.height; }
    else this.vy *= 0.6;
    // setupAnimationStates
    const d = this.data;
    if (this.resting) { d.fly = undefined; d.rest ??= this.tickCount; } else { d.rest = undefined; d.fly ??= this.tickCount; }
  }
  protected pushEntities() {}
  protected serverAiStep() {
    super.serverAiStep();
    const w = this.world, info = w.info, x = Math.floor(this.x), y = Math.floor(this.y), z = Math.floor(this.z);
    const conductor = (s: number) => (info.flags[s] & 16384) !== 0;
    if (this.resting) {
      if (conductor(w.getState(x, y + 1, z))) {
        if (this.rnd.int(200) === 0) this.yHeadRot = this.rnd.int(360);
        const p = w.player;
        if (p.alive && this.distSq(p.x, p.y, p.z) <= 16) this.wake();
      } else this.wake();
      return;
    }
    if (this.hasTarget && (w.getState(this.tx, this.ty, this.tz) !== 0 || this.ty <= w.minY)) this.hasTarget = false;
    if (!this.hasTarget || this.rnd.int(30) === 0 || (this.tx + 0.5 - this.x) ** 2 + (this.ty + 0.5 - this.y) ** 2 + (this.tz + 0.5 - this.z) ** 2 < 4) {
      this.tx = Math.floor(this.x + this.rnd.int(7) - this.rnd.int(7)); this.ty = Math.floor(this.y + this.rnd.int(6) - 2); this.tz = Math.floor(this.z + this.rnd.int(7) - this.rnd.int(7)); this.hasTarget = true;
    }
    const dx = this.tx + 0.5 - this.x, dy = this.ty + 0.1 - this.y, dz = this.tz + 0.5 - this.z;
    this.vx += (Math.sign(dx) * 0.5 - this.vx) * Math.fround(0.1); this.vy += (Math.sign(dy) * Math.fround(0.7) - this.vy) * Math.fround(0.1); this.vz += (Math.sign(dz) * 0.5 - this.vz) * Math.fround(0.1);
    const want = Math.fround((Math.atan2(this.vz, this.vx) * 180) / Math.PI) - 90;
    let diff = (want - this.yRot) % 360; if (diff >= 180) diff -= 360; if (diff < -180) diff += 360;
    this.zza = 0.5; this.yRot += diff;
    if (this.rnd.int(100) === 0 && conductor(w.getState(x, y + 1, z))) this.resting = true;
  }
  /** level event 1025: the bat takes off */
  private wake() { this.resting = false; this.world.sound('entity.bat.takeoff', this.x, this.y, this.z, 0.05, (this.rnd.float() - this.rnd.float()) * 0.2 + 1); }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean { if (this.alive && this.resting) this.resting = false; return super.hurt(type, amount, src); }
}

export function bat(): MobDef {
  return {
    type: 'bat', speedApart: true, width: 0.5, height: 0.9, eye: 0.45, babyWidth: 0.5, babyHeight: 0.9, babyEye: 0.45, maxHealth: 6, speed: 0.1, category: 'ambient', fallImmune: true, soundVolume: 0.1,
    shadow: 0.25, food: '', xp: 0, create: (w, d) => new Bat(w, d), quiet: true,
    // (Bat.isFlapping: not hanging, every tenth tick)
    flaps: (m) => !(m as Bat).resting && m.tickCount % 10 === 0,
    sounds: { ambient: 'entity.bat.ambient', hurt: 'entity.bat.hurt', death: 'entity.bat.death', step: '' },
    sound: (m, kind) => (kind === 'ambient' && (m as Bat).resting && m.rnd.int(4) !== 0 ? undefined : `entity.bat.${kind}`),
    // Bat.checkBatSpawnRules: under the surface, in the dark, on stone
    spawnRule: (c) => {
      if (c.seeSkyOrAbove()) return false;
      if (c.rnd(2) === 0) return false;
      if (c.rawLight() > c.rnd(4)) return false;
      return c.tag(0, -1, 0, 'bats_spawnable_on') && c.monsterGround();
    },
    goals: () => {},
  };
}
