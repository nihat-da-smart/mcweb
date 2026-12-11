// Fishing: FishingRodItem and FishingHook. The bobber flies out on its line, bobs on the water while fish come near (the
// wakes they leave, the splashes of the ones that only look), dips when one bites; reeled in then it brings up a catch from
// the fishing loot table (treasure only from open water) with a little experience. A bobber that lands on a mob, a dropped
// item or a boat hooks it, and reeling in pulls that closer.
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import { collide, clipLine, clipBox } from './mobs/physics';
import { Mob } from './mobs/entity';
import { EnderDragon } from './mobs/dragon';
import type { ItemEntity } from './entities';
import type { Boat } from './boats';
import { BOAT_HEIGHT } from './boats';
import type { Cart } from './carts';
import { CART_HEIGHT } from './carts';
import type { GThing } from './vibrations';
import { splashEffect } from './falls';
import { sinT, cosT } from '../gen/num';

const f = Math.fround, RAD = f(Math.PI / 180);
/** EntityType FISHING_BOBBER: sized(0.25F, 0.25F) */
const HALF = 0.125, SIZE = 0.25;
const FLYING = 0, HOOKED = 1, BOBBING = 2;
type Hooked = { kind: 'mob'; m: Mob } | { kind: 'player' } | { kind: 'item'; e: ItemEntity } | { kind: 'boat'; b: Boat } | { kind: 'cart'; c: Cart };
export interface Hook {
  x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  onGround: boolean; hCollision: boolean; state: number; tickCount: number; dead: boolean;
  /** time on the ground, the bite (ticks left to reel in), the fish on its way and the time before one comes */
  life: number; nibble: number; timeUntilLured: number; timeUntilHooked: number; fishAngle: number;
  /** FishingHook.openWater (treasure needs it), outOfWaterTime, biting */
  openWater: boolean; outOfWater: number; biting: boolean;
  hooked: Hooked | null;
  /** the luck of the sea and lure of the rod */
  luck: number; lure: number;
  leftOwner: boolean; firstTick: boolean; wasTouchingWater: boolean;
}

export class Fishing {
  /** Player.fishing: the bobber of the player's line */
  hook: Hook | null = null;
  constructor(private g: Game) {}
  private src(h: Hook): GThing { return { thing: 'projectile', owner: this.g.mobs.player, gone: () => h.dead }; }
  /** FishingRodItem.use: out goes the line, or it is reeled in (worn by what it brought). 1: done */
  use(): number {
    const g = this.g, sv = g.survival, p = g.player, rod = sv.inv.held; if (!rod || rod.id !== 'fishing_rod') return 0;
    const pitch = 0.4 / (Math.random() * 0.4 + 0.8);
    if (this.hook) {
      const dmg = this.retrieve(rod);
      if (dmg > 0) sv.damageHeld(dmg);
      g.sounds.play('entity.fishing_bobber.retrieve', 1, pitch, [p.x, p.y, p.z]);
      sv.useVibration(rod, 'item_interact_finish');
    } else {
      g.sounds.play('entity.fishing_bobber.throw', 0.5, pitch, [p.x, p.y, p.z]);
      // EnchantmentHelper.getFishingTimeReduction (lure: five seconds a level) and getFishingLuckBonus (luck of the sea)
      const ectx = { entity: 'player' as const, tool: rod };
      const lure = Math.trunc(f(sv.ench.modify(rod, 'fishing_time_reduction', 0, ectx, sv.erand) * 20)), luck = Math.trunc(sv.ench.modify(rod, 'fishing_luck_bonus', 0, ectx, sv.erand));
      this.cast(Math.max(0, luck), Math.max(0, lure));
      sv.useVibration(rod, 'item_interact_start');
    }
    return 1;
  }
  /** new FishingHook(player, level, luck, lureSpeed): from in front of the eyes, along the look, a little at random */
  private cast(luck: number, lure: number) {
    const p = this.g.player, xr = f(p.pitch), yr = f(p.yaw);
    const yCos = cosT(f(f(-yr * RAD) - f(Math.PI))), ySin = sinT(f(f(-yr * RAD) - f(Math.PI))), xCos = -cosT(f(-xr * RAD)), xSin = sinT(f(-xr * RAD));
    const x = p.x - ySin * 0.3, y = p.y + p.eyeHeight, z = p.z - yCos * 0.3;
    let vx = -ySin, vy = Math.min(Math.max(f(-(xSin / xCos)), -5), 5), vz = -yCos;
    const dist = Math.sqrt(vx * vx + vy * vy + vz * vz), tri = () => 0.5 + 0.0103365 * (Math.random() - Math.random());
    vx *= 0.6 / dist + tri(); vy *= 0.6 / dist + tri(); vz *= 0.6 / dist + tri();
    this.hook = {
      x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, onGround: false, hCollision: false, state: FLYING, tickCount: 0, dead: false,
      life: 0, nibble: 0, timeUntilLured: 0, timeUntilHooked: 0, fishAngle: 0, openWater: true, outOfWater: 0, biting: false, hooked: null,
      luck, lure, leftOwner: false, firstTick: true, wasTouchingWater: false,
    };
  }
  private discard(h: Hook) { h.dead = true; if (this.hook === h) this.hook = null; }
  /** FishingHook.shouldStopFishing: no rod in either hand, or more than 32 blocks off: the line is gone */
  private shouldStop(h: Hook): boolean {
    const g = this.g, sv = g.survival, p = g.player, inv = sv.inv;
    const holds = inv.items[inv.selected]?.id === 'fishing_rod' || inv.items[40]?.id === 'fishing_rod';
    if (!sv.dead && !sv.spectator && holds && (h.x - p.x) ** 2 + (h.y - p.y) ** 2 + (h.z - p.z) ** 2 <= 1024) return false;
    this.discard(h);
    return true;
  }
  /** FishingHook.tick */
  tick() {
    const h = this.hook; if (!h || h.dead) return;
    const g = this.g, w = g.world, info = g.info, p = g.player;
    h.ox = h.x; h.oy = h.y; h.oz = h.z;
    // Projectile.tick: GameEvent.PROJECTILE_SHOOT on the first tick; whether it is clear of the player yet
    if (h.tickCount === 0) g.vibes.post('projectile_shoot', h.x, h.y, h.z, g.mobs.player);
    if (!h.leftOwner) {
      // Projectile.isOutsideOwnerCollisionRange: clear of the player and of what they ride
      const q = [Math.min(h.x - HALF, h.x - HALF + h.vx) - 1, Math.min(h.y, h.y + h.vy) - 1, Math.min(h.z - HALF, h.z - HALF + h.vz) - 1, Math.max(h.x + HALF, h.x + HALF + h.vx) + 1, Math.max(h.y + SIZE, h.y + SIZE + h.vy) + 1, Math.max(h.z + HALF, h.z + HALF + h.vz) + 1];
      const v = p.vehicle, boxes: ArrayLike<number>[] = [p.box()];
      if (v instanceof Mob) boxes.push(v.box()); else if (v && g.boats.boats.list.includes(v as Boat)) boxes.push(g.boats.boats.box(v as Boat)); else if (v && g.carts.carts.list.includes(v as Cart)) boxes.push(g.carts.carts.box(v as Cart));
      h.leftOwner = !boxes.some((b) => q[0] < b[3] && q[3] > b[0] && q[1] < b[4] && q[4] > b[1] && q[2] < b[5] && q[5] > b[2]);
    }
    h.tickCount++;
    this.baseTick(h); if (h.dead) return;
    if (this.shouldStop(h)) return;
    if (h.onGround) { if (++h.life >= 1200) { this.discard(h); return; } } else h.life = 0;
    const bx = Math.floor(h.x), by = Math.floor(h.y), bz = Math.floor(h.z), s = w.getState(bx, by, bz), water = (info.fluid[s] & 3) === 1;
    const liquid = water ? ((info.fluid[w.getState(bx, by + 1, bz)] & 3) === 1 ? 1 : f((info.fluid[s] >> 4) / 9)) : 0, inWater = liquid > 0;
    if (h.state === FLYING) {
      if (h.hooked) { h.vx = h.vy = h.vz = 0; h.state = HOOKED; return; }
      if (inWater) { h.vx *= 0.3; h.vy *= 0.2; h.vz *= 0.3; h.state = BOBBING; return; }
      this.checkCollision(h);
    } else {
      if (h.state === HOOKED) {
        const t = h.hooked;
        if (t) {
          const pos = this.hookedPos(t);
          if (pos) { h.x = pos[0]; h.y = pos[1]; h.z = pos[2]; } else { h.hooked = null; h.state = FLYING; }
        }
        return;
      }
      if (h.state === BOBBING) {
        let force = h.y + h.vy - by - liquid;
        if (Math.abs(force) < 0.01) force += Math.sign(force) * 0.1;
        h.vx *= 0.9; h.vy -= force * Math.random() * 0.2; h.vz *= 0.9;
        h.openWater = h.nibble <= 0 && h.timeUntilHooked <= 0 ? true : h.openWater && h.outOfWater < 10 && this.openWaterAt(bx, by, bz);
        if (inWater) {
          h.outOfWater = Math.max(0, h.outOfWater - 1);
          if (h.biting) h.vy += -0.1 * Math.random() * Math.random();
          this.catchingFish(h, bx, by, bz);
        } else h.outOfWater = Math.min(10, h.outOfWater + 1);
      }
    }
    if (!water && !h.onGround && !h.hooked) h.vy -= 0.03;
    this.move(h);
    if (h.state === FLYING && (h.onGround || h.hCollision)) { h.vx = h.vy = h.vz = 0; }
    h.vx *= 0.92; h.vy *= 0.92; h.vz *= 0.92;
  }
  /** where a hooked thing holds the bobber (Entity.getY(0.8): four fifths of its height), or null when it is gone */
  private hookedPos(t: Hooked): number[] | null {
    if (t.kind === 'mob') { const m = t.m; return m.removed || !m.alive ? null : [m.x, m.y + m.height * 0.8, m.z]; }
    if (t.kind === 'player') { const g = this.g, p = g.player; return g.survival.dead || g.survival.spectator ? null : [p.x, p.y + p.height * 0.8, p.z]; }
    if (t.kind === 'item') { const e = t.e; return e.dead ? null : [e.x, e.y + 0.25 * 0.8, e.z]; }
    if (t.kind === 'cart') { const c = t.c; return c.dead ? null : [c.x, c.y + CART_HEIGHT * 0.8, c.z]; }
    const b = t.b; return b.dead ? null : [b.x, b.y + BOAT_HEIGHT * 0.8, b.z];
  }
  /** Entity.baseTick for the bobber: water carries it, and it splashes going in */
  private baseTick(h: Hook) {
    const g = this.g, w = g.world, info = g.info, q = [h.x - HALF + 0.001, h.y + 0.001, h.z - HALF + 0.001, h.x + HALF - 0.001, h.y + SIZE - 0.001, h.z + HALF - 0.001];
    let wh = 0, fx = 0, fy = 0, fz = 0, count = 0, ch = 0;
    for (let x = Math.floor(q[0]); x <= Math.ceil(q[3]) - 1; x++) for (let y = Math.floor(q[1]); y <= Math.ceil(q[4]) - 1; y++) for (let z = Math.floor(q[2]); z <= Math.ceil(q[5]) - 1; z++) {
      const fl = info.fluid[w.getState(x, y, z)]; if ((fl & 3) !== 1) continue;
      const top = y + ((info.fluid[w.getState(x, y + 1, z)] & 3) === 1 ? 1 : f((fl >> 4) / 9)); if (top < q[1]) continue;
      wh = Math.max(top - h.y, wh); ch = Math.max(wh, ch);
      const v = g.player.flow(x, y, z, 1), sc = ch < 0.4 ? ch : 1; fx += v[0] * sc; fy += v[1] * sc; fz += v[2] * sc; count++;
    }
    const inWater = wh > 0;
    if (inWater && !h.wasTouchingWater && !h.firstTick) splashEffect(g, h.x, h.y, h.z, h.vx, h.vy, h.vz, SIZE, 0.2, 'entity.generic.splash', 'entity.generic.splash', this.src(h));
    h.wasTouchingWater = inWater;
    // CurrentAccumulator.applyTo: the flow, normalised, times 0.014
    if (inWater && count && !(fx * fx + fy * fy + fz * fz < f(1.0e-5))) {
      const l = Math.sqrt(fx * fx + fy * fy + fz * fz); let ix = (fx / l) * 0.014, iy = (fy / l) * 0.014, iz = (fz / l) * 0.014;
      if (Math.abs(h.vx) < 0.003 && Math.abs(h.vz) < 0.003 && Math.sqrt(ix * ix + iy * iy + iz * iz) < f(0.0045)) { const il = Math.sqrt(ix * ix + iy * iy + iz * iz); ix = (ix / il) * f(0.0045); iy = (iy / il) * f(0.0045); iz = (iz / il) * f(0.0045); }
      h.vx += ix; h.vy += iy; h.vz += iz;
    }
    h.firstTick = false;
  }
  /** Entity.move for the bobber: blocks and solid things stop it, it keeps no momentum into a wall */
  private move(h: Hook) {
    const g = this.g, box = [h.x - HALF, h.y, h.z - HALF, h.x + HALF, h.y + SIZE, h.z + HALF];
    const m = h.vx * h.vx + h.vy * h.vy + h.vz * h.vz === 0 ? [0, 0, 0] : collide(g.world, g.blocks, g.info, box, h.vx, h.vy, h.vz, h.onGround, 0);
    const len = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    if (len > 1.0e-7 || h.vx * h.vx + h.vy * h.vy + h.vz * h.vz - len < 1.0e-7) { h.x += m[0]; h.y += m[1]; h.z += m[2]; }
    const xc = !(Math.abs(m[0] - h.vx) < f(1.0e-5)), zc = !(Math.abs(m[2] - h.vz) < f(1.0e-5)), vc = h.vy !== m[1];
    h.hCollision = xc || zc; h.onGround = vc && h.vy < 0;
    if (xc) h.vx = 0; if (zc) h.vz = 0; if (vc) h.vy = 0;
  }
  /** FishingHook.checkCollision (ProjectileUtil.getHitResultOnMoveVector): a block on the way stops it at its face, a mob, a dropped item or a boat hooks it */
  private checkCollision(h: Hook) {
    const g = this.g, x0 = h.x, y0 = h.y, z0 = h.z;
    let tx = x0 + h.vx, ty = y0 + h.vy, tz = z0 + h.vz;
    const hit = clipLine(g.world, g.blocks, g.info, x0, y0, z0, tx, ty, tz);
    if (hit) { tx = hit.x; ty = hit.y; tz = hit.z; }
    // ProjectileUtil.getEntityHitResult: the nearest box (grown by the margin) the path enters, of what the bobber may hook
    // (Projectile.canHitEntity: not the player nor what they ride until it is clear of them; FishingHook: dropped items too)
    const margin = Math.max(0, Math.min(0.3, (h.tickCount - 2) / 20)), dx = tx - x0, dy = ty - y0, dz = tz - z0, rides = g.player.vehicle;
    let best: Hooked | null = null, bd = Infinity, at = [x0, y0, z0];
    const test = (t: Hooked, bb: number[]) => {
      const k = clipBox(x0, y0, z0, dx, dy, dz, [bb[0] - margin, bb[1] - margin, bb[2] - margin, bb[3] + margin, bb[4] + margin, bb[5] + margin]); if (k < 0) return;
      const d = k * k * (dx * dx + dy * dy + dz * dz); if (d < bd) { bd = d; best = t; at = [x0 + dx * k, y0 + dy * k, z0 + dz * k]; }
    };
    const near = (o: { x: number; z: number }) => Math.abs(o.x - x0) < 8 && Math.abs(o.z - z0) < 8;
    // (the dragon only by its parts, which the bobber does not take hold of)
    for (const m of g.mobs.list) if (m.alive && !(m instanceof EnderDragon) && near(m) && !(!h.leftOwner && rides && (m.vehicle === rides || m === rides))) test({ kind: 'mob', m }, m.box());
    if (h.leftOwner && !g.survival.dead && !g.survival.spectator) test({ kind: 'player' }, g.player.box());
    for (const e of g.survival.entities.items) if (!e.dead && near(e)) test({ kind: 'item', e }, [e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125]);
    for (const b of g.boats.boats.list) if (!b.dead && near(b) && !(!h.leftOwner && rides === b)) test({ kind: 'boat', b }, g.boats.boats.box(b));
    for (const c of g.carts.carts.list) if (!c.dead && near(c) && !(!h.leftOwner && rides === c)) test({ kind: 'cart', c }, g.carts.carts.box(c));
    if (best) {
      // FishingHook.onHitEntity: it holds on (Projectile.onHit: GameEvent.PROJECTILE_LAND where it struck)
      h.hooked = best;
      g.vibes.post('projectile_land', at[0], at[1], at[2], this.src(h));
      return;
    }
    if (hit) {
      // FishingHook.onHitBlock: the move is scaled to the hit's distance (HitResult.distanceTo, which is squared); what the
      // block makes of it (a target, a bell)
      const l = Math.sqrt(h.vx * h.vx + h.vy * h.vy + h.vz * h.vz), d = (hit.x - x0) ** 2 + (hit.y - y0) ** 2 + (hit.z - z0) ** 2;
      if (l >= f(1.0e-5)) { h.vx = (h.vx / l) * d; h.vy = (h.vy / l) * d; h.vz = (h.vz / l) * d; } else { h.vx = h.vy = h.vz = 0; }
      g.projectiles.blockHit('player', hit.bx, hit.by, hit.bz, hit.face, hit.y - hit.by);
      g.vibes.post('projectile_land', hit.bx + 0.5, hit.by + 0.5, hit.bz + 0.5, this.src(h), g.world.getState(hit.bx, hit.by, hit.bz));
    }
  }
  /**
   * FishingHook.catchingFish: rain hurries the fish, a roof slows them. First the wait for one to come near (some only look
   * and splash), then its wake running in, then the bite (a splash, the bobber dips) and the second or two to reel it in.
   */
  private catchingFish(h: Hook, bx: number, by: number, bz: number) {
    const g = this.g, R = Math.random;
    let speed = 1;
    if (R() < 0.25 && g.weather.rainingAt(bx, by + 1, bz)) speed++;
    if (R() < 0.5 && !g.weather.canSeeSky(bx, by + 1, bz)) speed--;
    if (h.nibble > 0) {
      if (--h.nibble <= 0) { h.timeUntilLured = 0; h.timeUntilHooked = 0; h.biting = false; }
    } else if (h.timeUntilHooked > 0) {
      h.timeUntilHooked -= speed;
      if (h.timeUntilHooked > 0) {
        h.fishAngle = f(h.fishAngle + f(9.188 * (R() - R())));
        const a = f(h.fishAngle * RAD), sn = sinT(a), cs = cosT(a);
        const fx = h.x + sn * h.timeUntilHooked * f(0.1), fy = Math.floor(h.y) + 1, fz = h.z + cs * h.timeUntilHooked * f(0.1);
        if (g.blocks.name(g.world.getState(Math.floor(fx), Math.floor(fy - 1), Math.floor(fz))) === 'water') {
          if (R() < 0.15) this.send('bubble', fx, fy - 0.1, fz, 1, sn, 0.1, cs, 0);
          const px = f(sn * 0.04), pz = f(cs * 0.04);
          this.send('fishing', fx, fy, fz, 0, pz, 0.01, -px, 1);
          this.send('fishing', fx, fy, fz, 0, -pz, 0.01, px, 1);
        }
      } else {
        // the bite
        g.sounds.play('entity.fishing_bobber.splash', 0.25, 1 + (R() - R()) * 0.4, [h.x, h.y, h.z]);
        const y = h.y + 0.5, n = Math.trunc(1 + SIZE * 20);
        this.send('bubble', h.x, y, h.z, n, SIZE, 0, SIZE, 0.2);
        this.send('fishing', h.x, y, h.z, n, SIZE, 0, SIZE, 0.2);
        h.nibble = 20 + Math.floor(R() * 21);
        h.biting = true;
        // FishingHook.onSyncedDataUpdated(DATA_BITING): the bobber is pulled under
        h.vy = -0.4 * (0.6 + R() * 0.4);
      }
    } else if (h.timeUntilLured > 0) {
      h.timeUntilLured -= speed;
      let tease = 0.15;
      if (h.timeUntilLured < 20) tease += (20 - h.timeUntilLured) * 0.05;
      else if (h.timeUntilLured < 40) tease += (40 - h.timeUntilLured) * 0.02;
      else if (h.timeUntilLured < 60) tease += (60 - h.timeUntilLured) * 0.01;
      if (R() < tease) {
        const a = f(R() * 360 * RAD), d = 25 + R() * 35;
        const fx = h.x + sinT(a) * d * 0.1, fy = Math.floor(h.y) + 1, fz = h.z + cosT(a) * d * 0.1;
        if (g.blocks.name(g.world.getState(Math.floor(fx), Math.floor(fy - 1), Math.floor(fz))) === 'water') this.send('splash', fx, fy, fz, 2 + Math.floor(R() * 2), 0.1, 0, 0.1, 0);
      }
      if (h.timeUntilLured <= 0) { h.fishAngle = f(R() * 360); h.timeUntilHooked = 20 + Math.floor(R() * 61); }
    } else h.timeUntilLured = 100 + Math.floor(R() * 501) - h.lure;
  }
  /** ServerLevel.sendParticles: with no count one particle moving along the offset times the speed, else that many spread by it */
  private send(kind: string, x: number, y: number, z: number, count: number, dx: number, dy: number, dz: number, speed: number) {
    const fx = this.g.effects;
    if (count === 0) { fx.spawn(kind, x, y, z, dx * speed, dy * speed, dz * speed); return; }
    const gauss = () => { let u = 0; while (u === 0) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); };
    for (let i = 0; i < count; i++) fx.spawn(kind, x + gauss() * dx, y + gauss() * dy, z + gauss() * dz, gauss() * speed, gauss() * speed, gauss() * speed);
  }
  /** FishingHook.calculateOpenWater: the five by five around the bobber is water, with air (or lily pads) only above it */
  private openWaterAt(bx: number, by: number, bz: number): boolean {
    let prev = 2;
    for (let y = -1; y <= 2; y++) {
      const layer = this.layer(bx - 2, by + y, bz - 2, bx + 2, by + y, bz + 2);
      if (layer === 0) { if (prev === 2) return false; }
      else if (layer === 1) { if (prev === 0) return false; }
      else return false;
      prev = layer;
    }
    return true;
  }
  /** getOpenWaterTypeForArea: 0 above water (air or lily pads), 1 inside water (still water with nothing solid), 2 anything else */
  private layer(x0: number, y: number, z0: number, x1: number, _y1: number, z1: number): number {
    const g = this.g, info = g.info; let t = -1;
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const s = g.world.getState(x, y, z), name = g.blocks.name(s);
      const k = s === 0 || (info.flags[s] & 1) || name === 'lily_pad' ? 0 : (info.fluid[s] & 3) === 1 && (info.fluid[s] & 4) && info.collision[s] === 0 ? 1 : 2;
      if (t < 0) t = k; else if (t !== k) return 2;
    }
    return t < 0 ? 2 : t;
  }
  /**
   * FishingHook.retrieve: a hooked thing is pulled in (the rod takes 3 for an item, 5 for anything else); a bite brings the
   * catch (the fishing loot table with the rod's luck, flying to the player) and some experience; on the ground it takes 2.
   * The line is gone after
   */
  retrieve(rod: ItemStack): number {
    const h = this.hook, g = this.g, sv = g.survival, p = g.player; if (!h) return 0;
    if (this.shouldStop(h)) return 0;
    let dmg = 0;
    if (h.hooked) {
      this.pull(h, h.hooked);
      // FISHING_ROD_HOOKED with what was on the hook (an item on it counts as caught)
      const k = h.hooked, adv = g.advancements;
      const ent = k.kind === 'mob' ? adv.mobEnt(k.m) : k.kind === 'player' ? adv.ent(p) : k.kind === 'boat' ? adv.ent(k.b) : k.kind === 'cart' ? adv.ent(k.c) : { type: 'item', x: k.e.x, y: k.e.y, z: k.e.z };
      adv.fishingRodHooked(rod, ent, k.kind === 'item' ? [k.e.stack] : []);
      dmg = h.hooked.kind === 'item' ? 3 : 5;
    } else if (h.nibble > 0) {
      const luck = h.luck + Math.trunc(sv.attribute('luck', 0));
      const items = sv.loot.table('gameplay/fishing', { state: 0, x: h.x, y: h.y, z: h.z, tool: rod, entity: true, luck, hook: { openWater: h.openWater } });
      g.advancements.fishingRodHooked(rod, { type: 'fishing_bobber', x: h.x, y: h.y, z: h.z }, items);
      for (const st of items) {
        const xa = p.x - h.x, ya = p.y - h.y, za = p.z - h.z;
        sv.entities.spawn(h.x, h.y, h.z, st, xa * 0.1, ya * 0.1 + Math.sqrt(Math.sqrt(xa * xa + ya * ya + za * za)) * 0.08, za * 0.1, 0);
        // (one orb of all of it, not split into the usual sizes)
        sv.orbs.spawn(p.x, p.y + 0.5, p.z + 0.5, 1 + Math.floor(Math.random() * 6));
        if (sv.items.inTag(st.id, 'fishes')) sv.stats.custom('fish_caught');
      }
      dmg = 1;
    }
    if (h.onGround) dmg = 2;
    this.discard(h);
    return dmg;
  }
  /** FishingHook.pullEntity: a tenth of the way to the player, as a push */
  private pull(h: Hook, t: Hooked) {
    const p = this.g.player, dx = (p.x - h.x) * 0.1, dy = (p.y - h.y) * 0.1, dz = (p.z - h.z) * 0.1;
    if (t.kind === 'mob') { t.m.vx += dx; t.m.vy += dy; t.m.vz += dz; }
    else if (t.kind === 'item') { t.e.vx += dx; t.e.vy += dy; t.e.vz += dz; }
    else if (t.kind === 'cart') { t.c.vx += dx; t.c.vy += dy; t.c.vz += dz; }
    else if (t.kind === 'player') return;
    else if (!this.g.boats.boats.controller(t.b)) { t.b.vx += dx; t.b.vy += dy; t.b.vz += dz; }
  }
  /** FishingRodCast: the rod in the hand that holds the line shows it cast */
  castIn(hand: number): boolean {
    if (!this.hook) return false;
    const inv = this.g.survival.inv, main = inv.items[inv.selected]?.id === 'fishing_rod';
    return hand === (main ? 0 : 1);
  }
  clear() { this.hook = null; }
}
