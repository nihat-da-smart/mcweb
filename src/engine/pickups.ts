// ItemPickupParticle with ItemPickupParticleGroup: what someone takes (a dropped stack, an experience orb, an arrow or a
// trident) is drawn as it looked at that moment (its render state, taken at partial tick 1), flying to whoever took it in
// three client ticks: to the middle of the taker (half way from the feet to the eyes), followed as it moves, faster as it
// goes (the square of the time). The stack shows its count from before it was taken.
import type { ItemStack } from '../game/items';
import type { Arrow } from '../game/projectiles';

/** what is drawn: a stack as a dropped item (its bob and turn at that moment), an orb, an arrow as it lay */
export type PickupLook =
  | { kind: 'item'; stack: ItemStack; count: number; age: number; bobOffs: number }
  | { kind: 'orb'; icon: number; age: number }
  | { kind: 'arrow'; arrow: Arrow };
/** whoever takes it: their feet and eye height, read each tick (Entity.getX, getY, getEyeY) */
export interface Taker { readonly x: number; readonly y: number; readonly z: number; readonly eyeHeight: number }
export interface Pickup { look: PickupLook; x: number; y: number; z: number; light: number; taker: Taker; tx: number; ty: number; tz: number; txo: number; tyo: number; tzo: number; life: number }

/** ItemPickupParticle.LIFE_TIME */
const LIFE = 3;

export class Pickups {
  /** the ones drawn */
  list: Pickup[] = [];
  /** ParticleEngine.particlesToAdd: the ones added since the last tick, drawn from the next one on */
  private pending: Pickup[] = [];
  /** one taken at x, y, z (with the light there), flying to `taker` */
  add(look: PickupLook, x: number, y: number, z: number, light: number, taker: Taker) {
    const p: Pickup = { look, x, y, z, light, taker, tx: 0, ty: 0, tz: 0, txo: 0, tyo: 0, tzo: 0, life: 0 };
    this.follow(p); p.txo = p.tx; p.tyo = p.ty; p.tzo = p.tz;
    this.pending.push(p);
  }
  private follow(p: Pickup) { const t = p.taker; p.tx = t.x; p.ty = (t.y + t.y + t.eyeHeight) / 2; p.tz = t.z; }
  /** ParticleEngine.tick: ItemPickupParticle.tick for each, then the new ones join */
  tick() {
    for (const p of this.list) {
      p.life++;
      p.txo = p.tx; p.tyo = p.ty; p.tzo = p.tz;
      this.follow(p);
    }
    if (this.list.some((p) => p.life >= LIFE)) this.list = this.list.filter((p) => p.life < LIFE);
    if (this.pending.length) { for (const p of this.pending) this.list.push(p); this.pending.length = 0; }
  }
  /** ParticleEngine.clearParticles (a new level) */
  clear() { this.list = []; this.pending = []; }
  /** ParticleInstance.fromParticle: where one is drawn at a partial tick */
  at(p: Pickup, partial: number): [number, number, number] {
    let t = (p.life + partial) / LIFE; t *= t;
    const xt = p.txo + (p.tx - p.txo) * partial, yt = p.tyo + (p.ty - p.tyo) * partial, zt = p.tzo + (p.tz - p.tzo) * partial;
    return [p.x + (xt - p.x) * t, p.y + (yt - p.y) * t, p.z + (zt - p.z) * t];
  }
}
