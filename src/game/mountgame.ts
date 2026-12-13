// Riding mobs (horses, donkeys and mules; saddled pigs and striders): getting on and off (Entity.startRiding,
// AbstractHorse.getDismountLocationForPassenger), where the rider sits (positionRider), the keys of the rider and the charged
// jump (LocalPlayer.aiStep's jumpRidingScale), and the mount's inventory (HorseInventoryMenu).
import type { Game } from '../engine/game';
import { Horse } from './mobs/equine';
import { SteerableMob } from './mobs/steerable';
import { HappyGhast } from './mobs/happyghast';
import type { Mob } from './mobs/entity';
import { AbstractNautilus } from './mobs/nautilus';
import { HorseInventoryMenu, type StackList } from './menu';
import { HorseInventoryScreen } from '../ui/containers';
import { collectBoxes, intersectsAny } from './mobs/physics';
import { sinT, cosT } from '../gen/num';

const f = Math.fround, DEG = f(Math.PI / 180), scratch: number[] = [];
/** Player.getDismountPoses, with the heights of their boxes */
const POSES: ['stand' | 'crouch' | 'swim', number][] = [['stand', 1.8], ['crouch', 1.5], ['swim', 0.6]];
/** the mobs a player rides */
export type Steed = Horse | SteerableMob | HappyGhast | AbstractNautilus;

export class Mounts {
  /** LocalPlayer.jumpRidingTicks and jumpRidingScale: holding the jump key charges the jump bar */
  jumpTicks = 0; jumpScale = 0;
  /** the mount whose inventory the open menu shows */
  private menuHorse: Mob | null = null;
  constructor(private g: Game) {}
  /** the mob the player rides */
  get horse(): Horse | null { const v = this.g.player.vehicle; return v instanceof Horse ? v : null; }
  /** the horse, pig, strider, happy ghast or nautilus the player rides */
  get steed(): Steed | null { const v = this.g.player.vehicle; return v instanceof Horse || v instanceof SteerableMob || v instanceof HappyGhast || v instanceof AbstractNautilus ? v : null; }
  /** RidingEntitySoundInstance: the flight of the happy ghast the player rides, the swim of a nautilus */
  private flight: ReturnType<Game['sounds']['loop']> = null; private flightOf: string | null = null;
  /** LocalPlayer.jumpableVehicle: a mount the player steers, that can jump (a nautilus dashes) */
  jumpable(): Horse | AbstractNautilus | null { const h = this.steed; return (h instanceof Horse || h instanceof AbstractNautilus) && h.controlled && h.canJump() ? h : null; }

  /** Entity.startRiding with AbstractHorse.doPlayerRide: the player turns the way the horse looks */
  mount(h: Horse): boolean {
    const g = this.g, p = g.player;
    if (h.ridden || !h.alive || (p.vehicle && !this.horse)) return false;
    // Entity.startRiding: off the horse it was on first
    if (this.horse) this.dismount();
    h.data.eating = false; h.clearStanding();
    p.yaw = h.yRot; p.pitch = h.xRot;
    p.vehicle = h; h.ridden = true; p.rideStart();
    g.vibes.post('entity_mount', h.x, h.y, h.z, g.mobs.player);
    this.jumpTicks = 0; this.jumpScale = 0; p.xxa = 0; p.zza = 0;
    this.positionRider(h); p.ox = p.x; p.oy = p.y; p.oz = p.z;
    // ClientPacketListener.handleSetEntityPassengersPacket: how to get off again
    const key = g.keyLabel(g.options.keys.shift), msg = g.uiAssets.tr('mount.onboard', key);
    g.overlayMessage(msg === 'mount.onboard' ? `Press ${key} to Dismount` : msg);
    return true;
  }
  /** Entity.startRiding for a saddled pig or strider, a harnessed happy ghast or a tame nautilus (their mobInteract) */
  ride(m: SteerableMob | HappyGhast | AbstractNautilus): boolean {
    const g = this.g, p = g.player;
    if (m.ridden || !m.alive || (p.vehicle && !this.steed)) return false;
    if (this.steed) this.dismount();
    p.vehicle = m; if (m instanceof HappyGhast) m.addRider(); else m.ridden = true; p.rideStart();
    g.vibes.post('entity_mount', m.x, m.y, m.z, g.mobs.player);
    this.jumpTicks = 0; this.jumpScale = 0; p.xxa = 0; p.zza = 0;
    this.positionRider(m); p.ox = p.x; p.oy = p.y; p.oz = p.z;
    const key = g.keyLabel(g.options.keys.shift), msg = g.uiAssets.tr('mount.onboard', key);
    g.overlayMessage(msg === 'mount.onboard' ? `Press ${key} to Dismount` : msg);
    return true;
  }
  /** Entity.startRiding with force: the player back on a mount that came through a portal with them */
  seatPlayer(m: Mob) {
    if (m instanceof Horse) { m.ridden = false; this.mount(m); }
    else if (m instanceof SteerableMob || m instanceof HappyGhast || m instanceof AbstractNautilus) { if (!(m instanceof HappyGhast)) m.ridden = false; this.ride(m); }
  }
  /** Entity.positionRider: on the horse's seat, which moves back and up as it rears (getPassengerAttachmentPoint) */
  positionRider(h: Steed) {
    const p = this.g.player, s = h.seat();
    p.x = h.x + s[0]; p.y = h.y + s[1] - p.ridingOffset; p.z = h.z + s[2]; p.vx = 0; p.vy = 0; p.vz = 0;
  }
  /** Entity.stopRiding and LivingEntity.dismountVehicle */
  dismount() {
    const g = this.g, p = g.player, h = this.steed; if (!h) return;
    p.vehicle = null; if (h instanceof HappyGhast) h.removeRider(); else h.ridden = false; this.jumpTicks = 0; this.jumpScale = 0; if (h instanceof Horse) h.jumpPending = 0;
    g.vibes.post('entity_dismount', h.x, h.y, h.z, g.mobs.player);
    // a mount that is gone leaves the rider where it is; otherwise beside it (AbstractHorse.getDismountLocationForPassenger),
    // or on top of a happy ghast
    const to = h.removed ? [p.x, Math.max(p.y, h.y), p.z] as const : h instanceof HappyGhast ? h.dismountAt() : h instanceof AbstractNautilus ? [h.x, h.box()[4], h.z] as const : this.dismountSpot(h);
    p.x = to[0]; p.y = to[1]; p.z = to[2]; p.ox = p.x; p.oy = p.y; p.oz = p.z; p.vx = 0; p.vy = 0; p.vz = 0; p.fallDistance = 0;
    if (to[3]) p.pose = to[3];
  }
  /** to the side of the main hand first (the right one), then the other side, else where the horse stands */
  private dismountSpot(h: Horse | SteerableMob): readonly [number, number, number, ('stand' | 'crouch' | 'swim')?] {
    for (const side of [90, -90]) {
      // Entity.getCollisionHorizontalEscapeVector: just clear of the horse's box, along that direction
      const d = (h.width + 0.6 + f(1.0e-5)) / 2, a = f((h.yRot + side) * DEG), sn = -sinT(a), cs = cosT(a), m = Math.max(Math.abs(sn), Math.abs(cs));
      const spot = this.spotInDirection(h, (sn * d) / m, (cs * d) / m);
      if (spot) return spot;
    }
    return [h.x, h.y, h.z];
  }
  /** AbstractHorse.getDismountLocationInDirection: the first floor at most three quarters of a block above the horse with room for a pose */
  private spotInDirection(h: Horse | SteerableMob, dx: number, dz: number): [number, number, number, 'stand' | 'crouch' | 'swim'] | null {
    const g = this.g, w = g.world, info = g.info, b = g.blocks;
    const tx = h.x + dx, tz = h.z + dz, bx = Math.floor(tx), bz = Math.floor(tz), limit = h.y + h.height + 0.75;
    const top = (y: number) => { const sh = info.collision[w.getState(bx, y, bz)]; if (sh === 0) return -1; const a = info.shapes[sh]; let m = -1; for (let i = 0; i < a.length; i += 6) m = Math.max(m, a[i + 4]); return m; };
    // Level.getBlockFloorHeight: the top of the block's shape, or of a tall one below it (a fence), counted from this block
    const floorAt = (y: number) => { const t = top(y); if (t >= 0) return t; const below = top(y - 1); return below >= 1 ? below - 1 : -Infinity; };
    for (const [pose, height] of POSES) {
      let by = Math.floor(h.y);
      do {
        const fl = floorAt(by);
        if (by + fl > limit) break;
        // Strider.getDismountLocationForPassenger: never into lava
        if (fl > -Infinity && fl < 1 && !(h instanceof SteerableMob && (info.fluid[w.getState(bx, by, bz)] & 3) === 2)) {
          const y = by + fl, box = [tx - 0.3, y, tz - 0.3, tx + 0.3, y + height, tz + 0.3];
          collectBoxes(w, b, info, box, scratch);
          // (DismountHelper.canDismountTo: inside the world border too)
          if (!intersectsAny(box, scratch) && g.border.withinBox(box)) return [tx, y, tz, pose];
        }
        by++;
      } while (by < limit);
    }
    return null;
  }

  // ---------------- every game tick
  /** before the mobs move: a riding player remembers where it was (the camera glides between the two places), and may get off */
  preTick() {
    const g = this.g, p = g.player, h = this.steed; if (!h) return;
    p.rideTick(undefined, h instanceof Horse && h.canSprint);
    // Player.rideTick: the sneak key gets off; LivingEntity.baseTick: eyes under water get off a horse; so does a dead player, or a mount that is gone
    if (g.input.shift || g.survival.dead || h.removed || (p.eyeInWater && h.def.tags?.has('dismounts_underwater'))) this.dismount();
  }
  /** after the mobs moved: a menu of a mount closes when the mount is gone or out of reach (AbstractMountInventoryMenu.stillValid) */
  tick() {
    this.flightSound();
    const g = this.g, h = this.menuHorse; if (!h) return;
    if (!g.ui.screen) { this.menuHorse = null; return; }
    const p = g.player, b = h.box(), ex = p.x, ey = p.y + p.eyeHeight, ez = p.z;
    const dx = Math.max(b[0] - ex, 0, ex - b[3]), dy = Math.max(b[1] - ey, 0, ey - b[4]), dz = Math.max(b[2] - ez, 0, ez - b[5]), range = (g.survival.creative ? 5 : 3) + 4;
    if (!h.alive || dx * dx + dy * dy + dz * dz >= range * range) { this.menuHorse = null; g.ui.close(); }
  }
  /**
   * RidingEntitySoundInstance (LocalPlayer.startRiding): heard everywhere, louder the faster the mount goes; a happy ghast's
   * only out of the water, a nautilus's only under it
   */
  private flightSound() {
    const g = this.g, v = g.player.vehicle, ev = v instanceof HappyGhast ? 'entity.happy_ghast.riding' : v instanceof AbstractNautilus ? (v.def.type === 'zombie_nautilus' ? 'entity.zombie_nautilus.riding' : 'entity.nautilus.riding') : null;
    if (this.flight && (ev !== this.flightOf || !v || (v as { removed: boolean }).removed)) { this.flight.stop(); this.flight = null; this.flightOf = null; }
    if (!ev || !(v instanceof HappyGhast || v instanceof AbstractNautilus) || v.removed) return;
    if (!this.flight) { this.flight = g.sounds.loop(ev); this.flightOf = ev; }
    const sp = Math.fround(Math.hypot(v.vx, v.vy, v.vz)), under = v.eyeInWater === v instanceof AbstractNautilus;
    this.flight?.set(v.data.silent || !under || sp < 0.01 ? 0 : 5 * Math.min(sp, 1), 1);
  }
  /**
   * LocalPlayer.aiStep for a passenger: the movement keys as the mount reads them (KeyboardInput and modifyInput: a unit
   * vector, a little short of one, stretched to the square), and the jump key, whose release starts the jump it charged.
   */
  rideInput(wasJumping: boolean): number {
    const p = this.g.player, k = p.keys;
    const left = k.left === k.right ? 0 : k.left ? 1 : -1, forward = k.forward === k.backward ? 0 : k.forward ? 1 : -1, l = Math.hypot(left, forward);
    let ix = 0, iz = 0;
    if (l > 0) {
      ix = f((left / l) * 0.98); iz = f((forward / l) * 0.98);
      const len = Math.hypot(ix, iz), dxn = Math.abs(ix / len), dzn = Math.abs(iz / len), tan = dzn > dxn ? dxn / dzn : dzn / dxn, m = Math.min(len * Math.sqrt(1 + tan * tan), 1);
      ix = (ix / len) * m; iz = (iz / len) * m;
    }
    p.xxa = ix; p.zza = iz;
    const h = this.jumpable(), jump = !!k.jump;
    // (a camel's dash charges only once it has cooled down)
    if (!h || h.jumpCooldown > 0) { this.jumpScale = 0; return -1; }
    if (this.jumpTicks < 0) { this.jumpTicks++; if (this.jumpTicks === 0) this.jumpScale = 0; }
    // (what the jump let go was, for LocalPlayer.sendRidingJump; -1 when none was)
    if (wasJumping && !jump) { this.jumpTicks = -10; const power = Math.floor(f(this.jumpScale * 100)); h.onPlayerJump(power); return power; }
    else if (!wasJumping && jump) { this.jumpTicks = 0; this.jumpScale = 0; }
    else if (wasJumping) { this.jumpTicks++; this.jumpScale = this.jumpTicks < 10 ? f(this.jumpTicks * f(0.1)) : f(f(0.8) + f(f(2 / (this.jumpTicks - 9)) * f(0.1))); }
    return -1;
  }
  /** AbstractNautilus.openCustomInventoryScreen: a tame one's saddle and armour, to its own rider when it has one */
  openNautilus(n: AbstractNautilus) {
    const g = this.g, sv = g.survival;
    if (!n.tame || (n.isVehicle && g.player.vehicle !== n)) return;
    sv.stopDestroy(); this.menuHorse = n;
    let last = [n.equip[0]?.id, n.equip[1]?.id];
    const equip: StackList = {
      items: n.equip, changed: () => {
        for (let i = 0; i < 2; i++) { const st = n.equip[i]; if (st && st.id !== last[i]) n.playSound(n.equipSound(i as 0 | 1, st.id), 1, 1); }
        last = [n.equip[0]?.id, n.equip[1]?.id];
      },
    };
    const menu = new HorseInventoryMenu(sv.host, {
      equip, chest: null, columns: 0, armorIcon: 'container/slot/nautilus_armor_inventory',
      saddleOk: (id) => n.canWear() && n.canEquip(id, 'saddle'), armorOk: (id) => n.canWear() && n.canEquip(id, 'body'),
      saddleActive: () => n.canWear(), armorActive: () => n.canWear(),
    });
    g.ui.open(new HorseInventoryScreen(g, menu, g.uiAssets.tr('entity.minecraft.' + n.def.type), n, 'nautilus'));
  }
  /** AbstractHorse.openCustomInventoryScreen: only a tamed mount, and only to its own rider when it has one */
  openInventory(h: Horse) {
    const g = this.g, sv = g.survival;
    if (!h.tamed || (h.ridden && g.player.vehicle !== h)) return;
    sv.stopDestroy(); this.menuHorse = h;
    // LivingEntity.onEquipItem: a saddle or armour put on makes its sound
    let last = [h.equip[0]?.id, h.equip[1]?.id];
    const equip: StackList = {
      items: h.equip, changed: () => {
        for (let i = 0; i < 2; i++) { const st = h.equip[i]; if (st && st.id !== last[i]) h.playSound(i === 0 ? h.saddleSound() : h.equipSound(st.id), 1, 1); }
        last = [h.equip[0]?.id, h.equip[1]?.id];
      },
    };
    const menu = new HorseInventoryMenu(sv.host, {
      equip, chest: h.hasChest ? { items: h.items } : null, columns: h.columns, armorIcon: h.llama ? 'container/slot/llama_armor' : 'container/slot/horse_armor',
      saddleOk: (id) => h.canEquip(id, 'saddle'), armorOk: (id) => h.canEquip(id, 'body'),
      saddleActive: () => h.canWearSaddle() && !!h.def.tags?.has('can_equip_saddle'), armorActive: () => h.llama || !!h.def.tags?.has('can_wear_horse_armor'),
    });
    g.ui.open(new HorseInventoryScreen(g, menu, g.uiAssets.tr('entity.minecraft.' + h.def.type), h));
  }
}
