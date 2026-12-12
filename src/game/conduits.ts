// ConduitBlockEntity: a conduit wakes in a 3x3x3 of water framed by at least sixteen prismarine blocks (or sea lanterns)
// in the rings two blocks out, gives conduit power to players in water or rain within sixteen blocks for every seven of
// them, and with 42 hunts the monsters in water within eight blocks; its eye, cage and wind as ConduitRenderer draws them.
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { Mob } from './mobs/entity';

/** what a conduit keeps between ticks (tickCount, activeRotation, isActive, isHunting, effectBlocks, destroyTarget, nextAmbientSoundActivation) */
export interface ConduitState { tick: number; rot: number; active: boolean; hunting: boolean; frames: number[][]; target: Mob | null; nextAmbient: number }

/** the ring positions two blocks out whose blocks frame a conduit (ConduitBlockEntity.updateShape), in its order */
const RING: number[][] = [];
for (let ox = -2; ox <= 2; ox++) for (let oy = -2; oy <= 2; oy++) for (let oz = -2; oz <= 2; oz++) {
  const ax = Math.abs(ox), ay = Math.abs(oy), az = Math.abs(oz);
  if ((ax > 1 || ay > 1 || az > 1) && ((ox === 0 && (ay === 2 || az === 2)) || (oy === 0 && (ax === 2 || az === 2)) || (oz === 0 && (ax === 2 || ay === 2)))) RING.push([ox, oy, oz]);
}

export class Conduits {
  /** (kept beside the block entity, not in it: what is saved with the chunk is plain data, and a mob is not) */
  private states = new WeakMap<BlockEntity, ConduitState>();
  constructor(private g: Game) {}
  state(e: BlockEntity): ConduitState {
    let c = this.states.get(e);
    if (!c) { c = { tick: 0, rot: 0, active: false, hunting: false, frames: [], target: null, nextAmbient: 0 }; this.states.set(e, c); }
    return c;
  }
  /** serverTick and clientTick in one (the integrated server's and the client's level see the same) */
  tick(e: BlockEntity) {
    const g = this.g, c = this.state(e), time = g.sim.gameTime, at: [number, number, number] = [e.x + 0.5, e.y + 0.5, e.z + 0.5];
    c.tick++;
    if (time % 40 === 0) {
      const active = this.updateShape(e.x, e.y, e.z, c.frames);
      if (active !== c.active) g.sounds.play(active ? 'block.conduit.activate' : 'block.conduit.deactivate', 1, 1, at);
      c.active = active; c.hunting = c.frames.length >= 42;
      if (active) { this.applyEffects(e, c.frames.length); this.attack(e, c, c.frames.length >= 42); }
    }
    if (c.active) {
      if (time % 80 === 0) g.sounds.play('block.conduit.ambient', 1, 1, at);
      if (time > c.nextAmbient) { c.nextAmbient = time + 60 + Math.floor(Math.random() * 40); g.sounds.play('block.conduit.ambient.short', 1, 1, at); }
    }
    this.animate(e, c);
    if (c.active) c.rot++;
  }
  /** ConduitBlockEntity.updateShape: water all around (any water: flowing, waterlogged), and the frame blocks in the rings */
  private updateShape(x: number, y: number, z: number, frames: number[][]): boolean {
    const g = this.g, w = g.world, info = g.info;
    frames.length = 0;
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) if ((info.fluid[w.getState(x + ox, y + oy, z + oz)] & 3) !== 1) return false;
    const frame = g.sim.rules.tag('conduit_effect_block');
    for (const o of RING) if (frame[w.getState(x + o[0], y + o[1], z + o[2])]) frames.push([x + o[0], y + o[1], z + o[2]]);
    return frames.length >= 16;
  }
  /** ConduitBlockEntity.applyEffects: thirteen seconds of conduit power for a player in water or rain within the range */
  private applyEffects(e: BlockEntity, size: number) {
    const g = this.g, sv = g.survival, p = g.player, range = Math.trunc(size / 7) * 16;
    if (sv.dead || sv.spectator) return;
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z), d = (bx - e.x) ** 2 + (by - e.y) ** 2 + (bz - e.z) ** 2;
    if (d < range * range && (p.inWater || g.weather.inRain(p.x, p.y, p.z, p.y + p.height))) sv.effects.add({ id: 'conduit_power', dur: 260, amp: 0, ambient: true, particles: true, icon: true });
  }
  /** ConduitBlockEntity.updateAndAttackTarget: keep (or pick at random) a monster in water within eight blocks, and hurt it */
  private attack(e: BlockEntity, c: ConduitState, hunting: boolean) {
    const g = this.g, wet = (m: Mob) => m.inWater || g.weather.inRain(m.x, m.y, m.z, m.y + m.height);
    let t: Mob | null = null;
    // (a target read back from the save is found again by its uuid (EntityReference.getLivingEntity); one not found is let go)
    if (!c.target && e.conduitTarget) {
      const u = e.conduitTarget; c.target = g.mobs.list.find((m) => m.alive && !m.removed && g.cmdEntities.mob(m).uuid === u) ?? null;
      if (!c.target) { delete e.conduitTarget; g.world.markUnsaved(e.x, e.z); return; }
    }
    if (hunting) {
      if (!c.target) {
        const found = g.mobs.list.filter((m) => m.alive && !m.removed && m.def.monster && wet(m) && m.x + m.width / 2 > e.x - 8 && m.x - m.width / 2 < e.x + 9 && m.y + m.height > e.y - 8 && m.y < e.y + 9 && m.z + m.width / 2 > e.z - 8 && m.z - m.width / 2 < e.z + 9);
        t = found.length ? found[Math.floor(Math.random() * found.length)] : null;
      } else {
        const m = c.target, d = (Math.floor(m.x) - e.x) ** 2 + (Math.floor(m.y) - e.y) ** 2 + (Math.floor(m.z) - e.z) ** 2;
        t = m.alive && !m.removed && d < 64 ? m : null;
      }
    }
    if (t) { g.sounds.play('block.conduit.attack.target', 1, 1, [t.x, t.y, t.z]); t.hurt('magic', 4, null); }
    if (t !== c.target) { c.target = t; if (t) e.conduitTarget = g.cmdEntities.mob(t).uuid; else delete e.conduitTarget; g.world.markUnsaved(e.x, e.z); }
  }
  /** ConduitBlockEntity.animationTick: specks fly in from the frame to above the conduit, and from about its prey */
  private animate(e: BlockEntity, c: ConduitState) {
    const fx = this.g.effects, R = () => Math.fround(Math.random()), f = Math.fround;
    let hh = f(Math.sin((c.tick + 35) * 0.1) / 2 + 0.5); hh = f((hh * hh + hh) * 0.3);
    const ex = e.x + 0.5, ey = e.y + 1.5 + hh, ez = e.z + 0.5;
    for (const p of c.frames) if (Math.floor(Math.random() * 50) === 0) fx.spawn('nautilus', ex, ey, ez, -0.5 + R() + (p[0] - e.x), -2 + R() + (p[1] - e.y), -0.5 + R() + (p[2] - e.z));
    const t = c.target;
    if (t && !t.removed) fx.spawn('nautilus', t.x, t.eyeY, t.z, (-0.5 + R()) * (3 + t.width), -1 + R() * t.height, (-0.5 + R()) * (3 + t.width));
  }
  /** what ConduitRenderer.extractRenderState takes: awake, its turn (getActiveRotation), its age and whether it hunts */
  view(e: BlockEntity): { active: boolean; rot: number; tick: number; hunting: boolean } { const c = this.state(e); return { active: c.active, rot: c.rot, tick: c.tick, hunting: c.hunting }; }
}
