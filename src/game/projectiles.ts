// The entities of the world that are neither mobs nor dropped items: arrows (AbstractArrow with Projectile) and primed
// TNT (PrimedTnt). They move, hit and go off here; who gets hurt and how is the business of the mobs and the player.
import type { Cart } from './carts';
import type { Game } from '../engine/game';
import { limitPistonMovement, type Pushed } from './pistonpush';
import { F } from '../shared/stateinfo';
import { potionEffects, potionColor, type Effect, type EffectHolder } from './effects';
import type { HurtSource, Mob, Target } from './mobs/entity';
import { clipBox, clipLine, noCollision, type LineHit } from './mobs/physics';
import { triangle } from './combat';
import type { ItemStack } from './items';

/** who shot an arrow or lit a fuse: a mob, the player, or nobody */
export type Owner = Mob | 'player' | null;
export interface Arrow {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  yRot: number; xRot: number; yRotO: number; xRotO: number; tickCount: number; dead: boolean;
  inGround: boolean; inGroundTime: number; /** ticks spent stuck (it vanishes after a minute) */ life: number; /** the quiver after it struck */ shake: number;
  baseDamage: number; crit: boolean; /** AbstractArrow.Pickup: 0 nobody, 1 anybody, 2 creative players only */ pickup: number;
  owner: Owner; /** the arrow has left its owner's reach, so it can hit them too */ leftOwner: boolean;
  fireTicks: number; /** the item it was shot as and can be picked up as */ item: string; /** the block it stuck in */ lastState: number;
  /** AbstractArrow.firedFromWeapon: the bow it came from, whose enchantments (power, punch) it carries */
  weapon?: ItemStack;
  /** Arrow.addEffect: what a tipped arrow (or a stray's) does to whatever it hits */
  effects?: Effect[];
  /** AbstractArrow.soundEvent: the sound of its hit (a crossbow's bolt has its own) */
  hitSound?: string;
}
export interface PrimedTnt {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  fuse: number; owner: Owner; onGround: boolean; dead: boolean;
}
const DEG = Math.PI / 180, RAD = 180 / Math.PI, f = Math.fround;
// Direction steps by index: down, up, north, south, west, east
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
/** Projectile.lerpRotation: a fifth of the way towards the new angle, the short way round */
function lerpRotation(rotO: number, rot: number): number {
  while (rot - rotO < -180) rotO -= 360;
  while (rot - rotO >= 180) rotO += 360;
  return rotO + 0.2 * (rot - rotO);
}

/** a thrown item (ThrowableItemProjectile): snowballs, eggs, ender pearls, bottles o' enchanting, splash and lingering potions */
export interface Thrown { id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; item: string; potion: string; owner: Owner; leftOwner: boolean; dead: boolean; tickCount: number; }
/**
 * A fireball (AbstractHurtingProjectile): a ghast's large one, which blows up where it hits, or the small one of a blaze or
 * a dispenser, which sets fire. It needs no gravity: its motion grows along itself by the acceleration power every tick.
 */
export interface Fireball {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  small: boolean; /** LargeFireball.explosionPower */ power: number; /** accelerationPower */ accel: number;
  owner: Owner; leftOwner: boolean; dead: boolean; tickCount: number;
}
/** AreaEffectCloud: what a lingering potion leaves where it broke */
export interface Cloud { id: number; x: number; y: number; z: number; radius: number; potion: string; color: number; tickCount: number; dead: boolean; owner: Owner; victims: Map<unknown, number> }
/** ThrowableItemProjectile.getDefaultGravity of each kind */
const THROWN_GRAVITY: Record<string, number> = { splash_potion: 0.05, lingering_potion: 0.05, experience_bottle: 0.07 };
/** how each throwable leaves the hand (the item's use): its sound, the upward tilt and the speed */
export const THROWABLE: Record<string, [string, number, number]> = {
  snowball: ['entity.snowball.throw', 0, 1.5], egg: ['entity.egg.throw', 0, 1.5], blue_egg: ['entity.egg.throw', 0, 1.5], brown_egg: ['entity.egg.throw', 0, 1.5],
  ender_pearl: ['entity.ender_pearl.throw', 0, 1.5], experience_bottle: ['entity.experience_bottle.throw', -20, 0.7],
  splash_potion: ['entity.splash_potion.throw', -20, 0.5], lingering_potion: ['entity.lingering_potion.throw', -20, 0.5],
};
const EGG_VARIANT: Record<string, string> = { egg: 'temperate', blue_egg: 'cold', brown_egg: 'warm' };
export class Projectiles {
  arrows: Arrow[] = []; tnt: PrimedTnt[] = []; thrown: Thrown[] = []; spits: Thrown[] = []; clouds: Cloud[] = []; fireballs: Fireball[] = []; private nextId = 1;
  constructor(private game: Game) {}
  clear() { this.arrows = []; this.tnt = []; this.thrown = []; this.spits = []; this.clouds = []; this.fireballs = []; }
  /** the living thing behind an owner, as something that can be hurt or blamed */
  target(o: Owner): Target | null { return o === 'player' ? this.game.mobs.world.player : o; }

  // ---------------- arrows
  /** new Arrow(level, x, y, z): 0.5 wide and high, base damage 2 */
  private newArrow(x: number, y: number, z: number, owner: Owner, item: string, pickup: number): Arrow {
    const a: Arrow = {
      id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, yRot: 0, xRot: 0, yRotO: 0, xRotO: 0, tickCount: 0, dead: false,
      inGround: false, inGroundTime: 0, life: 0, shake: 0, baseDamage: 2, crit: false, pickup, owner, leftOwner: false, fireTicks: 0, item, lastState: 0,
    };
    this.arrows.push(a); return a;
  }
  /** Projectile.shoot: a direction, a speed, and how far off the mark a shot may go */
  private shoot(a: Arrow, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * uncertainty;
    a.vx = (dx * n + triangle(0, u)) * pow; a.vy = (dy * n + triangle(0, u)) * pow; a.vz = (dz * n + triangle(0, u)) * pow;
    a.yRot = a.yRotO = f(Math.atan2(a.vx, a.vz) * RAD); a.xRot = a.xRotO = f(Math.atan2(a.vy, Math.hypot(a.vx, a.vz)) * RAD);
    a.life = 0;
  }
  /** ProjectileDispenseBehavior for arrows: nobody's shot, anybody may pick it up (ArrowItem.asProjectile) */
  dispenseArrow(x: number, y: number, z: number, dx: number, dy: number, dz: number, item: string): Arrow {
    const a = this.newArrow(x, y, z, null, item, 1);
    this.shoot(a, dx, dy, dz, 1.1, 6);
    return a;
  }
  /** a mob's shot (Projectile.spawnProjectileUsingShoot) */
  shootFrom(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number, baseDamage: number, effects?: Effect[]): Arrow {
    const a = this.newArrow(x, y, z, owner, 'arrow', 0);
    a.baseDamage = baseDamage; if (effects) a.effects = effects; this.shoot(a, dx, dy, dz, pow, uncertainty);
    return a;
  }
  /** BowItem.shootProjectile: from just below the player's eyes along the view, with the player's own motion on top (Projectile.shootFromRotation) */
  shootFromPlayer(pow: number, uncertainty: number, crit: boolean, item: string, pickup: number, weapon?: ItemStack): Arrow {
    const p = this.game.player, a = this.newArrow(p.x, p.y + p.eyeHeight - 0.10000000149011612, p.z, 'player', item, pickup);
    const xr = f(p.pitch * DEG), yr = f(p.yaw * DEG);
    this.shoot(a, -Math.sin(yr) * Math.cos(xr), -Math.sin(xr), Math.cos(yr) * Math.cos(xr), pow, uncertainty);
    a.vx += p.x - p.ox; if (!p.onGround) a.vy += p.y - p.oy; a.vz += p.z - p.oz;
    a.crit = crit;
    if (weapon) {
      a.weapon = weapon;
      // EnchantmentHelper.onProjectileSpawned: flame sets the arrow alight
      const sv = this.game.survival;
      for (const [id, l] of sv.ench.of(weapon)) for (const e of sv.ench.defs[id]?.effects?.['minecraft:projectile_spawned'] ?? []) if (String(e.effect?.type).endsWith('ignite')) a.fireTicks = Math.max(a.fireTicks, Math.floor(sv.ench.value(e.effect.duration, l) * 20));
    }
    return a;
  }
  private arrowBox(a: Arrow): number[] { return [a.x - 0.25, a.y, a.z - 0.25, a.x + 0.25, a.y + 0.5, a.z + 0.25]; }
  /** the fluid the point of an arrow is in: 1 water, 2 lava, 0 neither */
  private fluidAt(x: number, y: number, z: number): number {
    const g = this.game, bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z), kind = g.info.fluid[g.world.getState(bx, by, bz)] & 3;
    return kind && y < by + g.player.fluidHeightAt(bx, by, bz, kind) ? kind : 0;
  }
  private tickArrow(a: Arrow) {
    const g = this.game, w = g.world, info = g.info, b = g.blocks;
    if (!w.isLoaded(Math.floor(a.x), Math.floor(a.z))) return;
    a.ox = a.x; a.oy = a.y; a.oz = a.z; a.yRotO = a.yRot; a.xRotO = a.xRot; a.tickCount++;
    const bx = Math.floor(a.x), by = Math.floor(a.y), bz = Math.floor(a.z), state = w.getState(bx, by, bz);
    // an arrow whose tip is inside a block's shape is stuck in it
    if (!(info.flags[state] & F.AIR) && info.collision[state] !== 0) {
      const sh = info.shapes[info.collision[state]], o = info.flags[state] & F.OFFSET ? info.offset(b.name(state), bx, bz) : null, lx = a.x - bx - (o ? o[0] : 0), ly = a.y - by, lz = a.z - bz - (o ? o[2] : 0);
      for (let i = 0; i < sh.length; i += 6) if (lx >= sh[i] && lx < sh[i + 3] && ly >= sh[i + 1] && ly < sh[i + 4] && lz >= sh[i + 2] && lz < sh[i + 5]) { a.vx = a.vy = a.vz = 0; a.inGround = true; break; }
    }
    if (a.shake > 0) a.shake--;
    const fluid = this.fluidAt(a.x, a.y, a.z);
    if (fluid === 1) a.fireTicks = 0;
    if (a.inGround) {
      // the block it stuck in is gone: it drops (AbstractArrow.shouldFall); else it waits out its minute
      const E = 0.06;
      if (a.lastState !== state && noCollision(w, b, info, [a.x - E, a.y - E, a.z - E, a.x + E, a.y + E, a.z + E])) {
        a.inGround = false; a.vx *= Math.random() * 0.2; a.vy *= Math.random() * 0.2; a.vz *= Math.random() * 0.2; a.life = 0;
      } else if (++a.life >= 1200) a.dead = true;
      a.inGroundTime++;
      return;
    }
    a.inGroundTime = 0;
    const px = a.x, py = a.y, pz = a.z;
    if (fluid === 1) {
      a.vx *= f(0.6); a.vy *= f(0.6); a.vz *= f(0.6);
      for (let i = 0; i < 4; i++) g.effects.spawn('bubble', px - a.vx * 0.25, py - a.vy * 0.25, pz - a.vz * 0.25, a.vx, a.vy, a.vz);
    }
    if (a.crit) for (let i = 0; i < 4; i++) g.effects.spawn('crit', px + (a.vx * i) / 4, py + (a.vy * i) / 4, pz + (a.vz * i) / 4, -a.vx, -a.vy + 0.2, -a.vz);
    a.xRot = lerpRotation(a.xRot, f(Math.atan2(a.vy, Math.hypot(a.vx, a.vz)) * RAD)); a.yRot = lerpRotation(a.yRot, f(Math.atan2(a.vx, a.vz) * RAD));
    this.checkLeftOwner(a);
    // AbstractArrow.stepMoveAndHit: up to the first block in the way, or whatever living thing comes before it
    const hit = clipLine(w, b, info, px, py, pz, px + a.vx, py + a.vy, pz + a.vz), tx = hit ? hit.x : px + a.vx, ty = hit ? hit.y : py + a.vy, tz = hit ? hit.z : pz + a.vz;
    const hits = this.findHitEntities(a, px, py, pz, tx, ty, tz);
    if (hits.length) { a.x = hits[0].x; a.y = hits[0].y; a.z = hits[0].z; } else { a.x = tx; a.y = ty; a.z = tz; }
    // Entity.applyEffectsFromBlocks: fire and lava on the way set it alight
    this.ignite(a, px, py, pz);
    if (!hits.length) { if (hit) this.onHitBlock(a, hit.bx, hit.by, hit.bz, hit.state, hit.x, hit.y, hit.z, hit.face); }
    else for (const h of hits) { this.onHitEntity(a, h.t); if (a.dead) break; }
    if (a.dead) return;
    if (fluid !== 1) { a.vx *= f(0.99); a.vy *= f(0.99); a.vz *= f(0.99); }
    if (!a.inGround) a.vy -= 0.05;
    // Entity.baseTick
    if (a.fireTicks > 0) a.fireTicks--;
    if (a.y < -64 - 64) a.dead = true;
  }
  /** fire and lava in the cells an arrow crossed in this tick */
  private ignite(a: Arrow, px: number, py: number, pz: number) {
    const g = this.game, w = g.world;
    for (const t of [0.5, 1]) {
      const x = px + (a.x - px) * t, y = py + (a.y - py) * t, z = pz + (a.z - pz) * t;
      if (this.fluidAt(x, y, z) === 2) { a.fireTicks = Math.max(a.fireTicks, 300); continue; }
      const n = g.blocks.name(w.getState(Math.floor(x), Math.floor(y), Math.floor(z)));
      if (n === 'fire' || n === 'soul_fire') a.fireTicks = Math.max(a.fireTicks, 160);
    }
  }
  private ownerBox(o: Owner): number[] | null {
    if (o === 'player') return this.game.survival.dead ? null : this.game.player.box();
    return o && !o.removed ? o.box() : null;
  }
  /** Projectile.checkLeftOwner: the arrow's sweep for this tick, grown by a block, no longer touches whoever shot it */
  private checkLeftOwner(a: Arrow) {
    if (a.leftOwner) return;
    const ob = this.ownerBox(a.owner); if (!ob) { a.leftOwner = true; return; }
    const s = this.sweep(a);
    a.leftOwner = !(s[0] < ob[3] && s[3] > ob[0] && s[1] < ob[4] && s[4] > ob[1] && s[2] < ob[5] && s[5] > ob[2]);
  }
  /** the box of an arrow stretched along its motion and inflated by one */
  private sweep(a: Arrow): number[] {
    const q = this.arrowBox(a);
    return [Math.min(q[0], q[0] + a.vx) - 1, Math.min(q[1], q[1] + a.vy) - 1, Math.min(q[2], q[2] + a.vz) - 1, Math.max(q[3], q[3] + a.vx) + 1, Math.max(q[4], q[4] + a.vy) + 1, Math.max(q[5], q[5] + a.vz) + 1];
  }
  /** ProjectileUtil.getManyEntityHitResult: everything alive the flight path runs through (or near, after the first ticks), nearest first */
  private findHitEntities(a: Arrow, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): { t: Target; x: number; y: number; z: number }[] {
    const g = this.game, sv = g.survival, out: { t: Target; x: number; y: number; z: number; d: number }[] = [], s = this.sweep(a);
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, margin = Math.max(0, Math.min(0.3, (a.tickCount - 2) / 20));
    const test = (t: Target, bb: number[]) => {
      if (!(s[0] < bb[3] && s[3] > bb[0] && s[1] < bb[4] && s[4] > bb[1] && s[2] < bb[5] && s[5] > bb[2])) return;
      let k = clipBox(x0, y0, z0, dx, dy, dz, bb), hx = 0, hy = 0, hz = 0;
      if (k >= 0) { hx = x0 + dx * k; hy = y0 + dy * k; hz = z0 + dz * k; }
      else if (margin > 0) {
        // a near miss counts when the gap to the box is open air
        k = clipBox(x0, y0, z0, dx, dy, dz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]); if (k < 0) return;
        hx = x0 + dx * k; hy = y0 + dy * k; hz = z0 + dz * k;
        let cx = (bb[0] + bb[3]) / 2, cy = (bb[1] + bb[4]) / 2, cz = (bb[2] + bb[5]) / 2;
        const wall = clipLine(g.world, g.blocks, g.info, hx, hy, hz, cx, cy, cz); if (wall) { cx = wall.x; cy = wall.y; cz = wall.z; }
        if (clipBox(hx, hy, hz, cx - hx, cy - hy, cz - hz, bb) < 0) return;
      } else return;
      out.push({ t, x: hx, y: hy, z: hz, d: (t.x - x0) ** 2 + (t.y - y0) ** 2 + (t.z - z0) ** 2 });
    };
    // Projectile.canHitEntity: not the one who shot it, until the arrow has left them
    for (const m of g.mobs.list) if (m.alive && !(m === a.owner && !a.leftOwner) && Math.abs(m.x - x0) < 8 && Math.abs(m.z - z0) < 8) test(m, m.box());
    if (!sv.dead && !sv.spectator && !(a.owner === 'player' && !a.leftOwner)) test(g.mobs.world.player, g.player.box());
    // minecarts can be shot
    if (g.carts) for (const c of g.carts.carts.list) if (!c.dead && Math.abs(c.x - x0) < 8 && Math.abs(c.z - z0) < 8) test({ x: c.x, y: c.y, z: c.z, isPlayer: false, cart: c } as unknown as Target, g.carts.carts.box(c));
    out.sort((p, q) => p.d - q.d);
    return out;
  }
  /** AbstractArrow.onHitEntity */
  private onHitEntity(a: Arrow, t: Target) {
    const g = this.game, sv = g.survival, pow = Math.hypot(a.vx, a.vy, a.vz);
    // EnchantmentHelper.modifyDamage with the bow it came from (power)
    const tType = t.isPlayer ? 'player' : (t as Mob).def?.type, ectx = { damage: 'arrow', direct: false, entity: tType, attacker: a.owner === 'player' ? 'player' : undefined, directAttacker: a.item === 'spectral_arrow' ? 'spectral_arrow' : 'arrow', tool: a.weapon ?? null };
    const base = a.weapon ? sv.ench.modify(a.weapon, 'damage', a.baseDamage, ectx, sv.erand) : a.baseDamage;
    let damage = Math.ceil(Math.min(Math.max(pow * base, 0), 2147483647));
    const cart = (t as unknown as { cart?: Cart }).cart;
    if (cart) {
      // VehicleEntity.hurtServer; MinecartTNT.hurtServer: a burning arrow sets it off at once, the harder the faster the arrow
      if (a.fireTicks > 0 && cart.type === 'tnt_minecart') g.carts.carts.explode(cart, pow * pow);
      else g.carts.carts.hurt(cart, damage, a.owner === 'player' && sv.creative);
      g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
      a.dead = true;
      return;
    }
    // a critical arrow adds up to half as much again, and two
    if (a.crit) damage = Math.min(Math.floor(Math.random() * (Math.trunc(damage / 2) + 2)) + damage, 2147483647);
    const src: HurtSource = { by: this.target(a.owner), x: a.x, y: a.y, z: a.z, mx: a.vx, mz: a.vz };
    const mob = t.isPlayer ? null : (t as Mob), fireBefore = mob ? mob.fireTicks : sv.fireTicks;
    // a burning arrow sets what it hits alight for five seconds
    if (a.fireTicks > 0) { if (mob) mob.fireTicks = Math.max(mob.fireTicks, 100); else sv.fireTicks = Math.max(sv.fireTicks, sv.invulnerable ? 1 : 100); }
    if (mob ? mob.hurt('arrow', damage, src) : sv.hurt('arrow', damage, src)) {
      // Arrow.doPostHurtEffects: its effects go into the target
      if (a.effects) for (const e of a.effects) (mob ? mob.effects : sv.effects).add({ ...e });
      // AbstractArrow.doKnockback: punch pushes the mob along the arrow's flight
      if (mob && a.weapon) {
        const kb = sv.ench.modify(a.weapon, 'knockback', 0, ectx, sv.erand), h = Math.hypot(a.vx, a.vz);
        if (kb > 0 && h > 0) { const k = (kb * 0.6) / h; mob.vx += a.vx * k; mob.vy += 0.1; mob.vz += a.vz * k; }
      }
      g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
      a.dead = true;
      return;
    }
    // it did no harm (a shield, a creative player, the moment after another blow): it bounces off (ProjectileDeflection.REVERSE)
    if (mob) mob.fireTicks = fireBefore; else sv.fireTicks = fireBefore;
    const rot = 170 + Math.random() * 20;
    a.vx *= -0.1; a.vy *= -0.1; a.vz *= -0.1; a.yRot += rot; a.yRotO += rot;
    if (a.vx * a.vx + a.vy * a.vy + a.vz * a.vz < 1.0e-7) { if (a.pickup === 1) sv.entities.spawn(a.x, a.y + 0.1, a.z, { id: a.item, count: 1 }); a.dead = true; }
  }
  /** AbstractArrow.onHitBlock: the arrow sticks a little short of the block, quivering */
  private onHitBlock(a: Arrow, bx: number, by: number, bz: number, state: number, hx = a.x, hy = a.y, hz = a.z, face = 1) {
    const g = this.game;
    a.lastState = state;
    // TargetBlock.onProjectileHit: a signal that says how close to the middle the arrow landed
    if (g.blocks.name(state) === 'target') g.sim.redstone.targetHit(bx, by, bz, hx, hy, hz, face, true);
    // TntBlock.onProjectileHit: a burning arrow lights it (a mob's arrow only where mobs may change the world)
    if (a.fireTicks > 0 && g.blocks.name(state) === 'tnt' && (a.owner === null || a.owner === 'player' || g.rules.mobGriefing) && this.prime(bx, by, bz, a.owner)) g.sim.setBlock(bx, by, bz, 0, 3);
    const back = f(0.05);
    a.x -= Math.sign(a.vx) * back; a.y -= Math.sign(a.vy) * back; a.z -= Math.sign(a.vz) * back;
    a.vx = a.vy = a.vz = 0;
    g.sounds.play(a.hitSound ?? 'entity.arrow.hit', 1, 1.2 / (Math.random() * 0.2 + 0.9), [a.x, a.y, a.z]);
    a.inGround = true; a.shake = 7; a.crit = false;
  }
  /** AbstractArrow.playerTouch: an arrow at rest goes back into the inventory of whoever walks over it */
  private pickUp() {
    const g = this.game, sv = g.survival, p = g.player;
    if (sv.dead || sv.spectator) return;
    const b = p.box(), q = [b[0] - 1, b[1] - 0.5, b[2] - 1, b[3] + 1, b[4] + 0.5, b[5] + 1];
    for (const a of this.arrows) {
      if (a.dead || !a.inGround || a.shake > 0 || a.pickup === 0) continue;
      const ab = this.arrowBox(a);
      if (!(ab[0] < q[3] && ab[3] > q[0] && ab[1] < q[4] && ab[4] > q[1] && ab[2] < q[5] && ab[5] > q[2])) continue;
      if (a.pickup === 2 ? !sv.creative : !sv.inv.add({ id: a.item, count: 1 })) continue;
      g.sounds.play('entity.item.pickup', 0.2, (Math.random() - Math.random()) * 1.4 + 2.0, [a.x, a.y, a.z]);
      a.dead = true;
    }
  }

  // ---------------- primed TNT
  /**
   * TntBlock.prime: the block at a position becomes a primed TNT entity that hops off in a random direction.
   * False when the game rule tnt_explodes forbids it. `fuse` in ticks (80, or the short fuse of a chain reaction).
   */
  prime(bx: number, by: number, bz: number, owner: Owner, fuse = 80, sound = true): boolean {
    const g = this.game; if (!g.rules.tntExplodes) return false;
    const rot = Math.random() * f(Math.PI * 2), x = bx + 0.5, z = bz + 0.5;
    this.tnt.push({ id: this.nextId++, x, y: by, z, ox: x, oy: by, oz: z, vx: -Math.sin(rot) * 0.02, vy: f(0.2), vz: -Math.cos(rot) * 0.02, fuse, owner, onGround: false, dead: false });
    if (sound) g.sounds.play('entity.tnt.primed', 1, 1, [x, by, z]);
    return true;
  }
  /** primed TNT as a piston sees it (Entity.move with MoverType.PISTON): this is what makes a TNT cannon aim */
  *pushed(): Iterable<Pushed> {
    const sim = this.game.sim, W = 0.49, box = (t: PrimedTnt) => [t.x - W, t.y, t.z - W, t.x + W, t.y + 0.98, t.z + W];
    for (const t of this.tnt) {
      if (t.dead) continue;
      yield {
        get x() { return t.x; }, get y() { return t.y; }, get z() { return t.z; }, get onGround() { return t.onGround; },
        box: () => box(t),
        pistonMove: (axis, amount, gameTime) => {
          amount = limitPistonMovement(t as PrimedTnt & { pistonDeltas?: number[]; pistonTime?: number }, axis, amount, gameTime); if (amount === 0) return;
          const mv = [0, 0, 0]; mv[axis] = amount;
          const m = sim.collideBox(box(t), mv[0], mv[1], mv[2]);
          t.x += m[0]; t.y += m[1]; t.z += m[2];
          t.onGround = m[1] !== mv[1] && mv[1] < 0;
        },
        setVel: (axis, v) => { if (axis === 0) t.vx = v; else if (axis === 1) t.vy = v; else t.vz = v; },
      };
    }
  }
  private tickTnt(t: PrimedTnt) {
    const g = this.game, W = 0.49;
    if (!g.world.isLoaded(Math.floor(t.x), Math.floor(t.z))) return;
    t.ox = t.x; t.oy = t.y; t.oz = t.z;
    t.vy -= 0.04;
    // Entity.move for a 0.98 cube
    const m = g.sim.collideBox([t.x - W, t.y, t.z - W, t.x + W, t.y + 0.98, t.z + W], t.vx, t.vy, t.vz);
    const hx = Math.abs(m[0] - t.vx) > 1.0e-9, hy = Math.abs(m[1] - t.vy) > 1.0e-9, hz = Math.abs(m[2] - t.vz) > 1.0e-9;
    t.x += m[0]; t.y += m[1]; t.z += m[2];
    t.onGround = hy && t.vy < 0;
    if (hx) t.vx = 0; if (hz) t.vz = 0; if (hy) t.vy = 0;
    t.vx *= f(0.98); t.vy *= f(0.98); t.vz *= f(0.98);
    if (t.onGround) { t.vx *= 0.7; t.vy *= -0.5; t.vz *= 0.7; }
    if (--t.fuse <= 0) {
      t.dead = true;
      // PrimedTnt.explode: power 4, from a sixteenth of the way up
      if (g.rules.tntExplodes) g.mobs.explode({ x: t.x, y: t.y + 0.98 * 0.0625, z: t.z, radius: 4, kind: 'tnt', owner: this.target(t.owner), tnt: t });
    } else {
      g.effects.spawn('smoke', t.x, t.y + 0.5, t.z, 0, 0, 0);
      if (t.y < -64 - 64) t.dead = true;
    }
  }

  // ---------------- tick
  // ---------------- thrown potions
  /** Projectile.spawnProjectileUsingShoot: a splash potion from just below a mob's eyes */
  throwPotion(owner: Mob, potion: string, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const t: Thrown = { id: this.nextId++, x: owner.x, y: owner.eyeY - 0.1, z: owner.z, ox: owner.x, oy: owner.eyeY - 0.1, oz: owner.z, vx: 0, vy: 0, vz: 0, item: 'splash_potion', potion, owner, leftOwner: false, dead: false, tickCount: 0 };
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * uncertainty;
    t.vx = (dx * n + triangle(0, u)) * pow; t.vy = (dy * n + triangle(0, u)) * pow; t.vz = (dz * n + triangle(0, u)) * pow;
    this.thrown.push(t);
  }
  /**
   * Item.use of a throwable: Projectile.spawnProjectileFromRotation from just below the player's eyes, along the look tilted
   * by the item's angle, with the player's own movement added (not the vertical part on the ground)
   */
  throwFromPlayer(stack: ItemStack): Thrown {
    const p = this.game.player, [, tilt, pow] = THROWABLE[stack.id], y = p.y + p.eyeHeight - f(0.1);
    const t: Thrown = { id: this.nextId++, x: p.x, y, z: p.z, ox: p.x, oy: y, oz: p.z, vx: 0, vy: 0, vz: 0, item: stack.id, potion: stack.potion ?? '', owner: 'player', leftOwner: false, dead: false, tickCount: 0 };
    const xr = f(p.pitch * DEG), yr = f(p.yaw * DEG), xr2 = f((p.pitch + tilt) * DEG);
    this.aim(t, -Math.sin(yr) * Math.cos(xr), -Math.sin(xr2), Math.cos(yr) * Math.cos(xr), pow, 1);
    t.vx += p.x - p.ox; if (!p.onGround) t.vy += p.y - p.oy; t.vz += p.z - p.oz;
    this.thrown.push(t); return t;
  }
  /** ProjectileDispenseBehavior for throwables: from 0.7 out of the dispenser's middle, with no thrower */
  dispenseThrown(stack: ItemStack, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const t: Thrown = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, item: stack.id, potion: stack.potion ?? '', owner: null, leftOwner: true, dead: false, tickCount: 0 };
    this.aim(t, dx, dy, dz, pow, uncertainty); this.thrown.push(t);
  }
  /** a mob's throw of an item (a snow golem's snowball): Projectile.spawnProjectileUsingShoot from just below its eyes */
  throwFromMob(owner: Mob, item: string, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const t: Thrown = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, item, potion: '', owner, leftOwner: false, dead: false, tickCount: 0 };
    this.aim(t, dx, dy, dz, pow, uncertainty); this.thrown.push(t);
  }
  /** Projectile.shoot */
  private aim(t: Thrown, dx: number, dy: number, dz: number, pow: number, uncertainty: number) {
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * uncertainty;
    t.vx = (dx * n + triangle(0, u)) * pow; t.vy = (dy * n + triangle(0, u)) * pow; t.vz = (dz * n + triangle(0, u)) * pow;
  }
  /** what a thrown item does where it lands (onHitEntity and onHit of each kind) */
  private landThrown(t: Thrown, target: Target | null, margin: number, ox: number, oy: number, oz: number) {
    const g = this.game, sv = g.survival, R = Math.random, by = this.target(t.owner), src: HurtSource = { by: (by as Mob) ?? undefined, x: t.x, y: t.y, z: t.z };
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    // the blow of a snowball, an egg or a pearl: nothing (three for a blaze from a snowball), but a knock and a flinch
    const hitWith = (dmg: number) => {
      if (!target) return;
      if (target === g.mobs.world.player) sv.hurt('thrown', dmg, src); else (target as Mob).hurt('thrown', target && (target as Mob).def?.type === 'blaze' && t.item === 'snowball' ? 3 : dmg, src);
    };
    switch (t.item) {
      case 'splash_potion': this.splash(t, margin); return;
      case 'lingering_potion': this.linger(t); return;
      case 'snowball': hitWith(0); for (let i = 0; i < 8; i++) g.effects.item('snowball', t.x, t.y, t.z, 0, 0, 0); return;
      case 'egg': case 'blue_egg': case 'brown_egg': {
        hitWith(0);
        // ThrownEgg.onHit: one time in eight a chick hatches, one time in 32 of those four of them
        if (Math.floor(R() * 8) === 0) {
          const n = Math.floor(R() * 32) === 0 ? 4 : 1;
          for (let i = 0; i < n; i++) { const c = g.mobs.spawn('chicken', t.x, t.y, t.z, true, Math.atan2(-t.vx, t.vz) * RAD); if (c) { c.age = -24000; c.data.variant = EGG_VARIANT[t.item]; } }
        }
        for (let i = 0; i < 8; i++) g.effects.item(t.item, t.x, t.y, t.z, 0, 0, 0);
        return;
      }
      case 'ender_pearl': {
        hitWith(0);
        for (let i = 0; i < 32; i++) g.effects.spawn('portal', t.x, t.y + R() * 2, t.z, gauss(), 0, gauss());
        // ThrownEnderpearl.onHit: the thrower, alive and awake, goes to where the pearl was at the start of this tick
        if (t.owner === 'player' && !sv.dead && !g.sleep.sleeping) {
          const p = g.player;
          if (R() < 0.05 && g.rules.spawnMonsters !== false) g.mobs.spawn('endermite', p.x, p.y, p.z, false, p.yaw);
          if (p.vehicle) g.mounts.dismount();
          p.setPos(ox, oy, oz); p.vx = p.vy = p.vz = 0; p.fallDistance = 0;
          sv.hurt('ender_pearl', 5, null);
          g.sounds.play('entity.player.teleport', 1, 1, [ox, oy, oz]);
        }
        return;
      }
      case 'experience_bottle': {
        // ThrownExperienceBottle.onHitAsPotion: the burst of a water bottle, and three to eleven points of experience
        this.burst(t, 0x385dc6, false);
        g.survival.orbs.award(t.x, t.y, t.z, 3 + Math.floor(R() * 5) + Math.floor(R() * 5));
        return;
      }
    }
  }
  /** level events 2002 and 2007: the glass, the coloured spray and the breaking sound where a bottle broke */
  private burst(t: Thrown, color: number, instant: boolean) {
    const g = this.game, R = Math.random;
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    const bx = Math.floor(t.x), by0 = Math.floor(t.y), bz = Math.floor(t.z), x = bx + 0.5, y = by0, z = bz + 0.5;
    for (let i = 0; i < 8; i++) g.effects.item(t.item === 'experience_bottle' ? 'experience_bottle' : 'splash_potion', x, y, z, gauss() * 0.15, R() * 0.2, gauss() * 0.15);
    const r = ((color >> 16) & 255) / 255, gr = ((color >> 8) & 255) / 255, b = (color & 255) / 255;
    for (let i = 0; i < 100; i++) {
      const dist = R() * 4, ang = R() * Math.PI * 2, xs = Math.cos(ang) * dist, ys = 0.01 + R() * 0.5, zs = Math.sin(ang) * dist, k = 0.75 + R() * 0.25;
      g.effects.spawn(instant ? 'instant_effect' : 'effect', x + xs * 0.1, y + 0.3, z + zs * 0.1, xs, ys, zs, [r * k, gr * k, b * k], dist);
    }
    g.sounds.play('entity.splash_potion.break', 1, R() * 0.1 + 0.9, [bx + 0.5, by0 + 0.5, bz + 0.5]);
  }
  /** ThrownLingeringPotion.onHitAsPotion: a cloud of radius 3 that waits half a second and shrinks away over thirty seconds */
  private linger(t: Thrown) {
    const effects = potionEffects(t.potion), color = potionColor(effects);
    this.burst(t, color, effects.some((e) => e[0] === 'instant_health' || e[0] === 'instant_damage'));
    this.clouds.push({ id: this.nextId++, x: t.x, y: t.y, z: t.z, radius: 3, potion: t.potion, color, tickCount: 0, dead: false, owner: t.owner, victims: new Map() });
  }
  /**
   * AreaEffectCloud.tick: every quarter second whoever stands inside it (not touched within the last second) gets a quarter
   * of the potion's effects, and the cloud shrinks half a block for each; the specks of its colour rise from it
   */
  private tickCloud(c: Cloud) {
    const g = this.game, sv = g.survival, R = Math.random, WAIT = 10, DURATION = 600;
    c.tickCount++;
    const waiting = c.tickCount < WAIT;
    // the particles (the client's half)
    const rad = waiting ? 0.2 : c.radius, n = waiting ? 2 : Math.ceil(Math.PI * c.radius * c.radius), col = [((c.color >> 16) & 255) / 255, ((c.color >> 8) & 255) / 255, (c.color & 255) / 255];
    for (let i = 0; i < n; i++) {
      const a = R() * Math.PI * 2, d = Math.sqrt(R()) * rad, x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      if (waiting) g.effects.spawn('entity_effect', x, c.y, z, 0, 0, 0, R() < 0.5 ? [1, 1, 1] : col);
      else g.effects.spawn('entity_effect', x, c.y, z, (0.5 - R()) * 0.15, 0.01, (0.5 - R()) * 0.15, col);
    }
    if (c.tickCount >= WAIT + DURATION) { c.dead = true; return; }
    if (waiting) return;
    c.radius -= 3 / DURATION; if (c.radius < 0.5) { c.dead = true; return; }
    if (c.tickCount % 5 !== 0) return;
    for (const [k, until] of c.victims) if (c.tickCount >= until) c.victims.delete(k);
    const effects = potionEffects(c.potion); if (!effects.length) { c.victims.clear(); return; }
    const by = this.target(c.owner), src = { by, x: c.x, y: c.y, z: c.z };
    const inside = (bb: number[]) => bb[3] > c.x - c.radius && bb[0] < c.x + c.radius && bb[4] > c.y && bb[1] < c.y + 0.5 && bb[5] > c.z - c.radius && bb[2] < c.z + c.radius;
    const touch = (key: unknown, x: number, z: number, bb: number[], holder: EffectHolder) => {
      if (c.dead || c.victims.has(key) || !inside(bb) || (x - c.x) ** 2 + (z - c.z) ** 2 > c.radius * c.radius) return;
      c.victims.set(key, c.tickCount + 20);
      for (const [id, dur, amp] of effects) {
        if (id === 'instant_health' || id === 'instant_damage' || id === 'saturation') { holder.instant(id, amp, 0.5, src); continue; }
        holder.add({ id, dur: dur === -1 ? -1 : Math.max(1, Math.trunc(dur * 0.25)), amp });
      }
      c.radius -= 0.5; if (c.radius < 0.5) c.dead = true;
    };
    if (!sv.dead && !sv.spectator) touch('player', g.player.x, g.player.z, g.player.box(), sv.effects);
    for (const m of g.mobs.list) if (m.alive) touch(m, m.x, m.z, m.box(), m.effects);
  }
  // ---------------- fireballs
  /** new LargeFireball or SmallFireball: at a point, moving along a direction at the acceleration power (0.1) */
  shootFireball(owner: Owner, x: number, y: number, z: number, dx: number, dy: number, dz: number, small: boolean, power = 1): Fireball {
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l;
    const b: Fireball = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: dx * n * 0.1, vy: dy * n * 0.1, vz: dz * n * 0.1, small, power, accel: 0.1, owner, leftOwner: false, dead: false, tickCount: 0 };
    this.fireballs.push(b); return b;
  }
  /** Projectile.deflect with ProjectileDeflection.AIM_DEFLECT by the player's blow: off where the player looks, the player's now */
  deflect(b: Fireball) {
    const p = this.game.player, e = p.look();
    b.vx = e[0]; b.vy = e[1]; b.vz = e[2]; b.owner = 'player';
    // AbstractHurtingProjectile.onDeflection: a blow sets the acceleration back to its start
    b.accel = 0.1;
  }
  /** the large fireball the crosshair is on (a pick radius of one block), with its distance along the look */
  pickFireball(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): { ball: Fireball; dist: number } | null {
    let best: { ball: Fireball; dist: number } | null = null;
    for (const b of this.fireballs) {
      if (b.dead || b.small) continue;
      const k = clipBox(x, y, z, dx * reach, dy * reach, dz * reach, [b.x - 1.5, b.y - 1, b.z - 1.5, b.x + 1.5, b.y + 2, b.z + 1.5]);
      if (k >= 0 && (!best || k * reach < best.dist)) best = { ball: b, dist: k * reach };
    }
    return best;
  }
  /** AbstractHurtingProjectile.tick */
  private tickFireball(b: Fireball) {
    const g = this.game, w = g.world, info = g.info, half = b.small ? 0.15625 : 0.5, h = b.small ? 0.3125 : 1;
    b.ox = b.x; b.oy = b.y; b.oz = b.z;
    // a fireball whose mob is gone, or that flies into unloaded land, is gone too
    if ((b.owner && b.owner !== 'player' && b.owner.removed) || !w.isLoaded(Math.floor(b.x), Math.floor(b.z))) { b.dead = true; return; }
    // applyInertia: faster along its way by the acceleration power, then slowed by the air (or more by water, with bubbles)
    const water = (info.fluid[w.getState(Math.floor(b.x), Math.floor(b.y + h / 2), Math.floor(b.z))] & 3) === 1, k = water ? f(0.8) : f(0.95);
    if (water) for (let i = 0; i < 4; i++) g.effects.spawn('bubble', b.x - b.vx * 0.25, b.y - b.vy * 0.25, b.z - b.vz * 0.25, b.vx, b.vy, b.vz);
    const l = Math.hypot(b.vx, b.vy, b.vz), n = l < 1.0e-5 ? 0 : 1 / l;
    b.vx = (b.vx + b.vx * n * b.accel) * k; b.vy = (b.vy + b.vy * n * b.accel) * k; b.vz = (b.vz + b.vz * n * b.accel) * k;
    // ProjectileUtil.getHitResultOnMoveVector: the blocks in the way, then whatever living thing is nearer
    const px = b.x, py = b.y, pz = b.z, margin = Math.max(0, Math.min(0.3, (b.tickCount - 2) / 20));
    const hit = clipLine(w, g.blocks, info, px, py, pz, px + b.vx, py + b.vy, pz + b.vz);
    let ex = hit ? hit.x : px + b.vx, ey = hit ? hit.y : py + b.vy, ez = hit ? hit.z : pz + b.vz;
    const area = [Math.min(px - half, px - half + b.vx) - 1, Math.min(py, py + b.vy) - 1, Math.min(pz - half, pz - half + b.vz) - 1, Math.max(px + half, px + half + b.vx) + 1, Math.max(py + h, py + h + b.vy) + 1, Math.max(pz + half, pz + half + b.vz) + 1];
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      if (!(area[0] < bb[3] && area[3] > bb[0] && area[1] < bb[4] && area[4] > bb[1] && area[2] < bb[5] && area[5] > bb[2])) return;
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator && (b.leftOwner || b.owner !== 'player')) test(g.mobs.world.player, g.player.box());
    for (const m of g.mobs.list) if (m.alive && (b.leftOwner || m !== b.owner)) test(m, m.box());
    if (best) { ex = px + (ex - px) * bestK; ey = py + (ey - py) * bestK; ez = pz + (ez - pz) * bestK; }
    b.x = ex; b.y = ey; b.z = ez;
    // Projectile.checkLeftOwner, after the hit was looked for
    if (!b.leftOwner) {
      const ob = this.ownerBox(b.owner), q = [b.x - half, b.y, b.z - half, b.x + half, b.y + h, b.z + half];
      const s = [Math.min(q[0], q[0] + b.vx) - 1, Math.min(q[1], q[1] + b.vy) - 1, Math.min(q[2], q[2] + b.vz) - 1, Math.max(q[3], q[3] + b.vx) + 1, Math.max(q[4], q[4] + b.vy) + 1, Math.max(q[5], q[5] + b.vz) + 1];
      if (!ob || !(s[0] < ob[3] && s[3] > ob[0] && s[1] < ob[4] && s[4] > ob[1] && s[2] < ob[5] && s[5] > ob[2])) b.leftOwner = true;
    }
    b.tickCount++;
    if (best || hit) this.fireballHit(b, best, best ? null : hit);
    // createParticleTrail
    if (!b.dead) g.effects.spawn('smoke', b.x, b.y + 0.5, b.z);
    if (b.y < w.minY - 128) b.dead = true;
  }
  /** LargeFireball.onHit (six points to whatever it hit, then the blast) and SmallFireball.onHit (five and fire, or fire on the block) */
  private fireballHit(b: Fireball, target: Target | null, block: LineHit | null) {
    const g = this.game, sv = g.survival, by = this.target(b.owner), src: HurtSource = { by: by ?? undefined, x: b.x, y: b.y, z: b.z, fireball: !b.small };
    const hurt = (dmg: number): boolean => (target === g.mobs.world.player ? sv.hurt('fireball', dmg, src) : (target as Mob).hurt('fireball', dmg, src));
    if (target) {
      if (!b.small) hurt(6);
      else {
        // SmallFireball.onHitEntity: five seconds of fire, which it keeps only if the blow landed
        const isPlayer = target === g.mobs.world.player, before = isPlayer ? sv.fireTicks : (target as Mob).fireTicks;
        if (isPlayer) g.mobs.world.ignitePlayer(5); else if (!(target as Mob).def.fireImmune) (target as Mob).fireTicks = Math.max((target as Mob).fireTicks, 100);
        if (!hurt(5)) { if (isPlayer) sv.fireTicks = before; else (target as Mob).fireTicks = before; }
      }
    } else if (block && b.small) {
      // SmallFireball.onHitBlock: fire in front of the face it hit (not from a mob where mob griefing is off)
      if (!(b.owner && b.owner !== 'player') || g.rules.mobGriefing !== false) {
        const fx = block.bx + DX[block.face], fy = block.by + DY[block.face], fz = block.bz + DZ[block.face];
        if (g.info.flags[g.world.getState(fx, fy, fz)] & F.AIR) g.sim.setBlock(fx, fy, fz, g.sim.fire.stateAt(fx, fy, fz), 3);
      }
    }
    if (!b.small) g.mobs.explode({ x: b.x, y: b.y, z: b.z, radius: b.power, kind: 'mob', source: null, owner: by, fire: g.rules.mobGriefing !== false });
    b.dead = true;
  }
  // ---------------- llama spit
  /** LlamaSpit: from beside the llama's head (half its width and a half out along its body's facing), shot at 1.5 with an uncertainty of 10 */
  spit(owner: Mob, tx: number, ty: number, tz: number) {
    const g = this.game, a = Math.fround(owner.yBodyRot * (Math.PI / 180)), r = (owner.width + 1) * 0.5;
    const x = owner.x - r * Math.sin(a), y = owner.eyeY - Math.fround(0.1), z = owner.z + r * Math.cos(a);
    const t: Thrown = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, item: 'llama_spit', potion: '', owner, leftOwner: false, dead: false, tickCount: 0 };
    const dx = tx - owner.x, dz = tz - owner.z, dy = ty - y + Math.sqrt(dx * dx + dz * dz) * Math.fround(0.2);
    const l = Math.hypot(dx, dy, dz), n = l < 1.0e-5 ? 0 : 1 / l, u = 0.0172275 * 10;
    t.vx = (dx * n + triangle(0, u)) * 1.5; t.vy = (dy * n + triangle(0, u)) * 1.5; t.vz = (dz * n + triangle(0, u)) * 1.5;
    // recreateFromPacket: the spray as it leaves
    for (let i = 0; i < 7; i++) { const k = 0.4 + 0.1 * i; g.effects.spawn('spit', x, y, z, t.vx * k, t.vy, t.vz * k); }
    this.spits.push(t);
  }
  /** LlamaSpit.tick: what it hits on the way takes one point of spit damage from the llama; it is gone in a block or in water */
  private tickSpit(t: Thrown) {
    const g = this.game, w = g.world, px = t.x, py = t.y, pz = t.z, margin = Math.max(0, Math.min(0.3, (t.tickCount - 2) / 20));
    t.ox = px; t.oy = py; t.oz = pz;
    const hit = clipLine(w, g.blocks, g.info, px, py, pz, px + t.vx, py + t.vy, pz + t.vz);
    const ex = hit ? hit.x : px + t.vx, ey = hit ? hit.y : py + t.vy, ez = hit ? hit.z : pz + t.vz;
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator) test(g.mobs.world.player, g.player.box());
    for (const m of g.mobs.list) if (m.alive && (t.leftOwner || m !== t.owner) && Math.abs(m.x - px) < 4 && Math.abs(m.z - pz) < 4) test(m, m.box());
    t.tickCount++;
    if (!t.leftOwner) { const ob = this.ownerBox(t.owner); if (!ob || !(t.x + 1.125 > ob[0] && t.x - 1.125 < ob[3] && t.y + 1.25 > ob[1] && t.y - 1 < ob[4] && t.z + 1.125 > ob[2] && t.z - 1.125 < ob[5])) t.leftOwner = true; }
    const target = best as Target | null;
    if (target) {
      const src: HurtSource = { by: t.owner as Mob, x: t.x, y: t.y, z: t.z };
      if (target === g.mobs.world.player) g.survival.hurt('spit', 1, src); else (target as Mob).hurt('spit', 1, src);
      t.dead = true; return;
    }
    if (hit) { t.dead = true; return; }
    // a block other than air in its box, or water: gone; else drag 0.99 and gravity 0.06
    const bx = Math.floor(ex), by = Math.floor(ey), bz = Math.floor(ez), st = w.getState(bx, by, bz);
    if ((st !== 0 && !(g.info.flags[st] & F.AIR)) || (g.info.fluid[st] & 3) === 1) { t.dead = true; return; }
    t.vx *= 0.99; t.vy *= 0.99; t.vz *= 0.99; t.vy -= 0.06;
    t.x = ex; t.y = ey; t.z = ez;
    if (t.y < -128) t.dead = true;
  }
  /** ThrowableProjectile.tick: gravity, then drag, then the move and whatever it hits on the way */
  private tickThrown(t: Thrown) {
    const g = this.game, w = g.world;
    t.ox = t.x; t.oy = t.y; t.oz = t.z;
    t.vy -= THROWN_GRAVITY[t.item] ?? 0.03;
    const water = (g.info.fluid[w.getState(Math.floor(t.x), Math.floor(t.y), Math.floor(t.z))] & 3) === 1, k = water ? 0.8 : 0.99;
    if (water) for (let i = 0; i < 4; i++) g.effects.spawn('bubble', t.x - t.vx * 0.25, t.y - t.vy * 0.25, t.z - t.vz * 0.25, t.vx, t.vy, t.vz);
    t.vx *= k; t.vy *= k; t.vz *= k;
    // ProjectileUtil.getHitResultOnMoveVector: blocks first, then the nearest living thing before that point (the thrower
    // only once the potion has got away from it), with a margin that grows over the first ticks
    const px = t.x, py = t.y, pz = t.z, margin = Math.max(0, Math.min(0.3, (t.tickCount - 2) / 20));
    const hit = clipLine(w, g.blocks, g.info, px, py, pz, px + t.vx, py + t.vy, pz + t.vz);
    let ex = hit ? hit.x : px + t.vx, ey = hit ? hit.y : py + t.vy, ez = hit ? hit.z : pz + t.vz;
    const area = [Math.min(px, px + t.vx) - 1.125, Math.min(py, py + t.vy) - 1, Math.min(pz, pz + t.vz) - 1.125, Math.max(px, px + t.vx) + 1.125, Math.max(py, py + t.vy) + 1.25, Math.max(pz, pz + t.vz) + 1.125];
    let best: Target | null = null, bestK = Infinity;
    const test = (tg: Target, bb: number[]) => {
      if (!(area[0] < bb[3] && area[3] > bb[0] && area[1] < bb[4] && area[4] > bb[1] && area[2] < bb[5] && area[5] > bb[2])) return;
      const kk = clipBox(px, py, pz, ex - px, ey - py, ez - pz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]);
      if (kk >= 0 && kk < bestK) { bestK = kk; best = tg; }
    };
    if (!g.survival.dead && !g.survival.spectator && (t.leftOwner || t.owner !== 'player')) test(g.mobs.world.player, g.player.box());
    for (const m of g.mobs.list) if (m.alive && (t.leftOwner || m !== t.owner)) test(m, m.box());
    if (best) { ex = px + (ex - px) * bestK; ey = py + (ey - py) * bestK; ez = pz + (ez - pz) * bestK; }
    t.x = ex; t.y = ey; t.z = ez;
    // Projectile.tick: checkLeftOwner (the box swept by the motion, grown by a block) and the age
    if (!t.leftOwner) {
      const ob = this.ownerBox(t.owner), q = [t.x - 0.125, t.y, t.z - 0.125, t.x + 0.125, t.y + 0.25, t.z + 0.125];
      const s = [Math.min(q[0], q[0] + t.vx) - 1, Math.min(q[1], q[1] + t.vy) - 1, Math.min(q[2], q[2] + t.vz) - 1, Math.max(q[3], q[3] + t.vx) + 1, Math.max(q[4], q[4] + t.vy) + 1, Math.max(q[5], q[5] + t.vz) + 1];
      if (!ob || !(s[0] < ob[3] && s[3] > ob[0] && s[1] < ob[4] && s[4] > ob[1] && s[2] < ob[5] && s[5] > ob[2])) t.leftOwner = true;
    }
    t.tickCount++;
    if (best || hit) { this.landThrown(t, best, margin, t.ox, t.oy, t.oz); t.dead = true; return; }
    if (t.y < -128) t.dead = true;
  }
  /**
   * AbstractThrownPotion.onHit and ThrownSplashPotion.onHitAsPotion: everything whose box comes within four blocks of the
   * potion's gets the effects, the less the further off; then the coloured burst, the glass and the sound
   */
  private splash(t: Thrown, margin: number) {
    const g = this.game, sv = g.survival, effects = potionEffects(t.potion), by = this.target(t.owner), src = { by, x: t.x, y: t.y, z: t.z };
    const pb = [t.x - 0.125, t.y, t.z - 0.125, t.x + 0.125, t.y + 0.25, t.z + 0.125];
    const apply = (bb: number[], holder: EffectHolder) => {
      const q = [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin];
      const dx = Math.max(pb[0] - q[3], q[0] - pb[3], 0), dy = Math.max(pb[1] - q[4], q[1] - pb[4], 0), dz = Math.max(pb[2] - q[5], q[2] - pb[5], 0), d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= 16) return;
      const e = 1 - Math.sqrt(d2) / 4;
      for (const [id, dur, amp] of effects) {
        if (id === 'instant_health' || id === 'instant_damage' || id === 'saturation') { holder.instant(id, amp, e, src); continue; }
        const n = dur === -1 ? -1 : Math.trunc(e * dur + 0.5); if (n === -1 || n > 20) holder.add({ id, dur: n, amp });
      }
    };
    const near = (bb: number[]) => bb[3] > pb[0] - 4 && bb[0] < pb[3] + 4 && bb[4] > pb[1] - 2 && bb[1] < pb[4] + 2 && bb[5] > pb[2] - 4 && bb[2] < pb[5] + 4;
    if (!sv.dead && !sv.spectator && near(g.player.box())) apply(g.player.box(), sv.effects);
    for (const m of g.mobs.list) if (m.alive && near(m.box())) apply(m.box(), m.effects);
    // level event 2002 (2007 for a potion with an instant effect) at the bottom centre of its block, and 1053 for the sound
    const color = potionColor(effects), instant = effects.some((e) => e[0] === 'instant_health' || e[0] === 'instant_damage');
    const bx = Math.floor(t.x), by0 = Math.floor(t.y), bz = Math.floor(t.z), x = bx + 0.5, y = by0, z = bz + 0.5, R = Math.random;
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    for (let i = 0; i < 8; i++) g.effects.item('splash_potion', x, y, z, gauss() * 0.15, R() * 0.2, gauss() * 0.15);
    const r = ((color >> 16) & 255) / 255, gr = ((color >> 8) & 255) / 255, b = (color & 255) / 255;
    for (let i = 0; i < 100; i++) {
      const dist = R() * 4, ang = R() * Math.PI * 2, xs = Math.cos(ang) * dist, ys = 0.01 + R() * 0.5, zs = Math.sin(ang) * dist, k = 0.75 + R() * 0.25;
      g.effects.spawn(instant ? 'instant_effect' : 'effect', x + xs * 0.1, y + 0.3, z + zs * 0.1, xs, ys, zs, [r * k, gr * k, b * k], dist);
    }
    g.sounds.play('entity.splash_potion.break', 1, R() * 0.1 + 0.9, [bx + 0.5, by0 + 0.5, bz + 0.5]);
  }

  tick() {
    if (this.clouds.length) { for (const c of this.clouds) if (!c.dead) this.tickCloud(c); this.clouds = this.clouds.filter((c) => !c.dead); }
    if (this.fireballs.length) { for (const b of this.fireballs) if (!b.dead) this.tickFireball(b); if (this.fireballs.some((b) => b.dead)) this.fireballs = this.fireballs.filter((b) => !b.dead); }
    if (this.thrown.length) { for (const t of this.thrown) if (!t.dead) this.tickThrown(t); if (this.thrown.some((t) => t.dead)) this.thrown = this.thrown.filter((t) => !t.dead); }
    if (this.spits.length) { for (const t of this.spits) if (!t.dead) this.tickSpit(t); this.spits = this.spits.filter((t) => !t.dead); }
    if (this.arrows.length) {
      // (Entity.applyEffectsFromBlocks: what an arrow touches hears about it, flying or stuck)
      for (const a of this.arrows) if (!a.dead) { this.tickArrow(a); if (!a.dead) this.game.touchBox([a.x - 0.25, a.y, a.z - 0.25, a.x + 0.25, a.y + 0.5, a.z + 0.25]); }
      this.pickUp();
      if (this.arrows.some((a) => a.dead)) this.arrows = this.arrows.filter((a) => !a.dead);
    }
    if (this.tnt.length) {
      // a fuse lit in this tick (a chain reaction) starts to burn in the next one
      const n = this.tnt.length;
      for (let i = 0; i < n; i++) { const t = this.tnt[i]; if (!t.dead) this.tickTnt(t); }
      if (this.tnt.some((t) => t.dead)) this.tnt = this.tnt.filter((t) => !t.dead);
    }
  }
  /** a mob that is gone no longer owns anything (its arrows can hit anybody from then on) */
  forget(m: Mob) { for (const a of this.arrows) if (a.owner === m) { a.owner = null; a.leftOwner = true; } for (const t of this.tnt) if (t.owner === m) t.owner = null; for (const b of this.fireballs) if (b.owner === m) b.dead = true; }
  save(): unknown {
    return {
      a: this.arrows.filter((a) => !a.dead).map((a) => ({ p: [a.x, a.y, a.z], v: [a.vx, a.vy, a.vz], r: [a.yRot, a.xRot], g: a.inGround, l: a.life, d: a.baseDamage, c: a.crit, k: a.pickup, i: a.item, f: a.fireTicks, s: a.lastState, o: a.owner === 'player' ? 1 : 0, h: a.hitSound })),
      t: this.tnt.filter((t) => !t.dead).map((t) => ({ p: [t.x, t.y, t.z], v: [t.vx, t.vy, t.vz], f: t.fuse, o: t.owner === 'player' ? 1 : 0 })),
      b: this.fireballs.filter((b) => !b.dead).map((b) => ({ p: [b.x, b.y, b.z], v: [b.vx, b.vy, b.vz], s: b.small ? 1 : 0, e: b.power, a: b.accel, o: b.owner === 'player' ? 1 : 0 })),
    };
  }
  load(o: any) {
    this.clear(); if (!o || typeof o !== 'object') return;
    for (const s of Array.isArray(o.a) ? o.a : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v)) continue;
      const a = this.newArrow(s.p[0], s.p[1], s.p[2], s.o ? 'player' : null, typeof s.i === 'string' ? s.i : 'arrow', s.k ?? 0);
      a.vx = s.v[0]; a.vy = s.v[1]; a.vz = s.v[2]; a.yRot = a.yRotO = s.r?.[0] ?? 0; a.xRot = a.xRotO = s.r?.[1] ?? 0; a.inGround = !!s.g; a.life = s.l ?? 0; a.baseDamage = s.d ?? 2; a.crit = !!s.c; a.fireTicks = s.f ?? 0; a.lastState = s.s ?? 0; if (typeof s.h === 'string') a.hitSound = s.h;
      a.leftOwner = true; a.tickCount = 20;
    }
    for (const s of Array.isArray(o.b) ? o.b : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v)) continue;
      this.fireballs.push({ id: this.nextId++, x: s.p[0], y: s.p[1], z: s.p[2], ox: s.p[0], oy: s.p[1], oz: s.p[2], vx: s.v[0], vy: s.v[1], vz: s.v[2], small: !!s.s, power: s.e ?? 1, accel: s.a ?? 0.1, owner: s.o ? 'player' : null, leftOwner: true, dead: false, tickCount: 20 });
    }
    for (const s of Array.isArray(o.t) ? o.t : []) {
      if (!Array.isArray(s.p) || !Array.isArray(s.v)) continue;
      this.tnt.push({ id: this.nextId++, x: s.p[0], y: s.p[1], z: s.p[2], ox: s.p[0], oy: s.p[1], oz: s.p[2], vx: s.v[0], vy: s.v[1], vz: s.v[2], fuse: s.f ?? 80, owner: s.o ? 'player' : null, onGround: false, dead: false });
    }
  }
}
