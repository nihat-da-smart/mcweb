// Boats in the game: what the movement code in boats.ts needs from the world (who is in the way, where a passenger gets off,
// what a broken boat leaves), and what the player does with boats: placing them (BoatItem), getting in and steering,
// hitting them, opening a chest boat.
import type { Game } from '../engine/game';
import { Boats, BOAT_HEIGHT, BOAT_WIDTH, boatKind, type Boat, type BoatPeer } from './boats';
import { ChestMenu } from './menu';
import { ChestScreen } from '../ui/containers';
import { collectBoxes } from './mobs/physics';
import { Mob } from './mobs/entity';
import { Knot, elasticPull, type Holder, type HolderInfo } from './mobs/leash';
import type { GSource, GThing } from './vibrations';
import { splashEffect } from './falls';
import { sinT, cosT } from '../gen/num';
import type { ItemStack } from './items';

const f = Math.fround, DEG = f(Math.PI / 180), scratch: number[] = [];
/** Player.getDismountPoses, with the heights of their boxes */
const POSES: ['stand' | 'crouch' | 'swim', number][] = [['stand', 1.8], ['crouch', 1.5], ['swim', 0.6]];
/** the entity_type tag cannot_be_pushed_onto_boats (the player is never a mob here), and the kinds that never ride (canRide) */
const NOT_PUSHED_IN = new Set(['elder_guardian', 'cod', 'pufferfish', 'salmon', 'tropical_fish', 'dolphin', 'squid', 'glow_squid', 'tadpole', 'creaking', 'nautilus', 'zombie_nautilus', 'sulfur_cube', 'ender_dragon', 'wither', 'warden']);
/** the subclasses of Animal: they sit further back, and sideways in a full boat */
const ANIMALS = new Set(['armadillo', 'axolotl', 'bee', 'camel', 'camel_husk', 'cat', 'chicken', 'cow', 'donkey', 'fox', 'frog', 'goat', 'happy_ghast', 'hoglin', 'horse', 'llama', 'mule', 'mooshroom', 'nautilus', 'ocelot', 'panda', 'parrot', 'pig', 'polar_bear', 'rabbit', 'sheep', 'skeleton_horse', 'sniffer', 'strider', 'trader_llama', 'turtle', 'wolf', 'zombie_horse', 'zombie_nautilus']);

export class BoatGame {
  boats: Boats;
  /** the boat whose chest the open menu shows */
  private menuBoat: Boat | null = null;
  constructor(private g: Game) {
    const sv = g.survival;
    this.boats = new Boats({
      blocks: g.blocks, info: g.info, level: g.world,
      peers: () => this.peers(),
      entityBoxes: (b, r, out) => this.entityBoxes(b, r, out),
      touch: (b, box) => g.touchBox(box, this.src(b), b.onGround),
      stepOn: (b, x, y, z) => {
        // RedStoneOreBlock.stepOn and SculkSensorBlock.stepOn: anything on top
        g.sim.redstone.touchOre(x, y, z);
        g.sculk.stepOn(x, y, z, this.src(b), b.x, b.y, b.z);
      },
      destroyBlock: (b, x, y, z) => g.mobs.world.destroyBlock(x, y, z, true, this.src(b)),
      random: Math.random,
      tag: (s, t) => g.mobs.world.blockTag(s, t),
      fastLava: () => g.sim.fastLava,
      minY: g.world.minY,
      inRain: (b) => g.weather.inRain(b.x, b.y, b.z, b.y + BOAT_HEIGHT),
      onDestroy: (b, drop) => this.destroyed(b, drop),
      onHurt: (b, by) => g.vibes.post('entity_damage', b.x, b.y, b.z, (by as GSource | null) ?? null),
      onSound: (name, x, y, z, volume, pitch) => g.sounds.play(name, volume, pitch, [x, y, z]),
      onParticle: (name, x, y, z, vx, vy, vz) => g.effects.spawn(name, x, y, z, vx, vy, vz),
      // Entity.doWaterSplashEffect: with someone steering it is that one's movement that counts, louder
      onSplash: (b) => { const c = this.boats.controller(b); splashEffect(g, b.x, b.y, b.z, c ? c.vx : b.vx, c ? c.vy : b.vy, c ? c.vz : b.vz, BOAT_WIDTH, c ? 0.9 : 0.2, 'entity.generic.splash', 'entity.generic.splash', this.src(b)); },
      onEvent: (b, ev, x, y, z, state) => g.vibes.post(ev, x, y, z, ev === 'splash' ? this.who(this.boats.controller(b)) : this.src(b), state ?? -1),
      onMount: (b, r, on) => g.vibes.post(on ? 'entity_mount' : 'entity_dismount', b.x, b.y, b.z, this.who(r)),
      onEject: (b, r) => this.dismount(b, r),
      onTurn: (r, by) => { if (r.isPlayer) g.player.turnO += by; else (r as unknown as Mob).yHeadRot = f((r as unknown as Mob).yHeadRot + by); },
      onBody: (r, body) => {
        if (r.isPlayer) return;
        // Mob.clampHeadRotationToBody
        const m = r as unknown as Mob, max = m.maxHeadYRot(); m.yBodyRot = body;
        const d = wrap(body - m.yHeadRot), c = Math.max(-max, Math.min(max, d)); m.yHeadRot = f(m.yHeadRot + d - c);
      },
      pushedIn: (p) => !p.isPlayer && !NOT_PUSHED_IN.has((p as unknown as Mob).def.type),
      animal: (p) => !p.isPlayer && ANIMALS.has((p as unknown as Mob).def.type),
      pushable: (p) => (p.isPlayer ? !sv.spectator && !sv.dead && !g.player.onClimbable() : (p as unknown as Mob).pushable() && !(p as unknown as Mob).noPhysics),
      turnsFreely: (p) => !p.isPlayer && (p as unknown as Mob).def.type === 'breeze',
      isVehicle: (p) => !p.isPlayer && (p as unknown as Mob).isVehicle,
      leashTick: (b) => this.leashTick(b),
    });
    g.player.fluidBox = (q) => this.fluidBox(g.player.vehicle, q) as typeof q | null;
  }
  /** AbstractBoat.modifyPassengerFluidInteractionBox: above water a passenger feels only the water over the boat's top */
  fluidBox(vehicle: unknown, q: number[]): number[] | null {
    const b = vehicle as Boat | null; if (!b || !this.boats.list.includes(b) || this.boats.isUnderWater(b)) return q;
    const top = b.y + BOAT_HEIGHT;
    return top >= q[4] ? null : [q[0], Math.max(q[1], top), q[2], q[3], q[4], q[5]];
  }
  /** the living things boats deal with: the player (not a spectator, not dead) and the mobs */
  private *peers(): Iterable<BoatPeer> {
    const g = this.g, sv = g.survival;
    if (!sv.spectator && !sv.dead) yield g.player as unknown as BoatPeer;
    for (const m of g.mobs.list) if (m.alive) yield m as unknown as BoatPeer;
  }
  /** a boat as the source of a game event: the one steering it is its owner (SculkShriekerBlockEntity.tryGetPlayer) */
  src(b: Boat): GThing { return { thing: 'vehicle', owner: this.who(this.boats.controller(b)), gone: () => b.dead }; }
  private who(p: BoatPeer | null): import('./mobs/entity').Target | null { return !p ? null : p.isPlayer ? this.g.mobs.player : (p as unknown as Mob); }
  /** AbstractBoat.canVehicleCollide: what pushes and is not in the boat stops it, the living and the minecarts */
  private entityBoxes(b: Boat, r: number[], out: number[]) {
    const q = [r[0] - 1.0e-7, r[1] - 1.0e-7, r[2] - 1.0e-7, r[3] + 1.0e-7, r[4] + 1.0e-7, r[5] + 1.0e-7], h = this.boats.h;
    const hit = (bb: number[]) => bb[0] < q[3] && bb[3] > q[0] && bb[1] < q[4] && bb[4] > q[1] && bb[2] < q[5] && bb[5] > q[2];
    for (const p of this.peers()) { if (p.vehicle === b || (h.pushable && !h.pushable(p))) continue; const bb = p.box(); if (hit(bb)) out.push(bb[0], bb[1], bb[2], bb[3], bb[4], bb[5]); }
    const carts = this.g.carts?.carts;
    if (carts) for (const c of carts.list) { if (c.dead) continue; const bb = carts.box(c); if (hit(bb)) out.push(bb[0], bb[1], bb[2], bb[3], bb[4], bb[5]); }
  }

  // ---------------- every game tick
  /** the boat the player sits in */
  riding(): Boat | null { const v = this.g.player.vehicle as Boat | null; return v && this.boats.list.includes(v) ? v : null; }
  /** before the boats move: a riding player remembers where it was (the camera glides between the two places) */
  preTick() { this.g.player.turnO = 0; if (this.riding()) this.g.player.rideTick(); }
  tick() {
    const g = this.g, p = g.player, boats = this.boats;
    // (the boats of chunks that are not running wait)
    const before = boats.list.map((b) => [b, b.x, b.z] as [Boat, number, number]);
    boats.tick((b) => g.world.isLoaded(Math.floor(b.x), Math.floor(b.z)));
    void before;
    // LivingEntity.pushEntities: whoever walks into a boat shoves it (AbstractBoat.push)
    if (boats.list.length) {
      for (const peer of this.peers()) {
        if (peer.vehicle) continue;
        const bb = peer.box();
        for (const b of boats.inBox(bb[0], bb[1], bb[2], bb[3], bb[4], bb[5])) boats.pushPeer(b, peer);
      }
    }
    // Player.rideTick: the sneak key gets the player out
    { const b = this.riding(); if (b && (g.input.shift || g.survival.dead)) boats.stopRiding(b, p as unknown as BoatPeer); }
    this.portalTick();
    // a chest boat's menu closes when the boat is gone or out of reach (ContainerEntity.isChestVehicleStillValid)
    if (this.menuBoat) {
      const b = this.menuBoat;
      if (!g.ui.screen) this.menuBoat = null;
      else if (b.dead || !this.inReach(b, 4)) { this.menuBoat = null; g.ui.close(); }
    }
  }
  /** LocalPlayer.rideTick: the movement keys steer the boat the player sits in (the boat takes them in its next tick) */
  input(k: { left: boolean; right: boolean; forward: boolean; backward: boolean }) {
    const b = this.riding(); if (!b || this.boats.controller(b) !== (this.g.player as unknown as BoatPeer)) return;
    b.input = [k.left, k.right, k.forward, k.backward];
  }
  /** LocalPlayer.isHandsBusy: rowing keeps the hands from anything else */
  handsBusy(): boolean { const b = this.riding(); return !!b && this.boats.controller(b) === (this.g.player as unknown as BoatPeer) && b.input.some((v) => v); }
  /** Entity.turn of a passenger: AbstractBoat.onPassengerTurned holds the view within 105 degrees of the bow */
  passengerTurned() { const b = this.riding(); if (b) this.boats.clampRotation(b, this.g.player as unknown as BoatPeer); }
  /** Player.isWithinEntityInteractionRange(box, extra) */
  private inReach(b: Boat, extra: number): boolean {
    const p = this.g.player, bb = this.boats.box(b), ex = p.x, ey = p.y + p.eyeHeight, ez = p.z;
    const dx = Math.max(bb[0] - ex, 0, ex - bb[3]), dy = Math.max(bb[1] - ey, 0, ey - bb[4]), dz = Math.max(bb[2] - ez, 0, ez - bb[5]), r = (this.g.survival.creative ? 5 : 3) + extra;
    return dx * dx + dy * dy + dz * dz < r * r;
  }

  // ---------------- getting out and breaking
  /**
   * LivingEntity.dismountVehicle with AbstractBoat.getDismountLocationForPassenger: out to the side the passenger faces, onto a
   * floor there or a block lower (not over water) where one of its poses fits; else on top of the boat. From a boat that is
   * gone it stays where it is.
   */
  private dismount(b: Boat, r: BoatPeer) {
    const g = this.g, w = g.world, info = g.info, isP = r.isPlayer;
    let to: number[] | null = null, pose: 'stand' | 'crouch' | 'swim' | null = null;
    if (b.dead) to = [r.x, Math.max(r.y, b.y), r.z];
    else {
      const width = isP ? 0.6 : r.width, d = (f(BOAT_WIDTH * f(Math.SQRT2)) + width + f(1.0e-5)) / 2, a = f(r.yRot * DEG);
      const sn = -sinT(a), cs = cosT(a), m = Math.max(Math.abs(sn), Math.abs(cs)), tx = b.x + (sn * d) / m, tz = b.z + (cs * d) / m;
      const bx = Math.floor(tx), by = Math.floor(b.y + BOAT_HEIGHT), bz = Math.floor(tz);
      if ((info.fluid[w.getState(bx, by - 1, bz)] & 3) !== 1) {
        const top = (y: number) => { const sh = info.collision[w.getState(bx, y, bz)]; if (sh === 0) return -1; const s = info.shapes[sh]; let mx = -1; for (let i = 0; i < s.length; i += 6) mx = Math.max(mx, s[i + 4]); return mx; };
        const floorAt = (y: number) => { const t = top(y); if (t >= 0) return t; const below = top(y - 1); return below >= 1 ? below - 1 : -Infinity; };
        const targets: number[][] = [];
        for (const y of [by, by - 1]) { const fl = floorAt(y); if (fl > -Infinity && fl < 1) targets.push([tx, y + fl, tz]); }
        const poses: ['stand' | 'crouch' | 'swim', number][] = isP ? POSES : [['stand', r.box()[4] - r.box()[1]]];
        outer: for (const [ps, hgt] of poses) for (const t of targets) {
          const half = width / 2, box = [t[0] - half, t[1], t[2] - half, t[0] + half, t[1] + hgt, t[2] + half];
          // DismountHelper.canDismountTo: the blocks only
          const hook = info.entityBoxes; info.entityBoxes = null;
          try { collectBoxes(w, g.blocks, info, box, scratch); } finally { info.entityBoxes = hook; }
          // (and inside the world border)
          let free = g.border.withinBox(box);
          for (let i = 0; i < scratch.length && free; i += 6) free = !(box[0] < scratch[i + 3] && box[3] > scratch[i] && box[1] < scratch[i + 4] && box[4] > scratch[i + 1] && box[2] < scratch[i + 5] && box[5] > scratch[i + 2]);
          if (free) { to = t; pose = ps; break outer; }
        }
      }
      if (!to) to = [b.x, b.y + BOAT_HEIGHT, b.z];
    }
    r.x = to[0]; r.y = to[1]; r.z = to[2]; r.vx = 0; r.vy = 0; r.vz = 0;
    if (isP) { const p = g.player; p.ox = p.x; p.oy = p.y; p.oz = p.z; p.fallDistance = 0; if (pose) p.pose = pose; }
    else { const m = r as unknown as Mob; m.ox = m.x; m.oy = m.y; m.oz = m.z; m.fallDistance = 0; }
  }
  /**
   * VehicleEntity.destroy and AbstractChestBoat.remove: the boat as an item (unless it was taken away by a creative player's
   * blow or the entity_drops rule is off) and what its chest held (ContainerEntity.chestVehicleRemoved, 26.4: only with the
   * entity_drops rule; a player's own blow that destroys it angers the piglins about whatever the rule)
   */
  private destroyed(b: Boat, drop: boolean) {
    const g = this.g, sv = g.survival, R = Math.random, tri = (mode: number, dev: number) => mode + dev * (R() - R());
    // AbstractBoat.remove: its own lead drops
    if (b.leash) this.dropLeash(b, true);
    if (b.items && drop && b.byPlayer) g.mobs.angerPiglins(true);
    if (b.items && g.rules.entityDrops) {
      const x = Math.floor(b.x), y = Math.floor(b.y), z = Math.floor(b.z);
      for (const s of b.items) {
        if (!s) continue;
        const px = x + R() * 0.75 + 0.125, py = y + R() * 0.75, pz = z + R() * 0.75 + 0.125;
        while (s.count > 0) { const n = Math.min(s.count, Math.floor(R() * 21) + 10); s.count -= n; sv.entities.spawn(px, py, pz, { ...s, count: n }, tri(0, 0.11485000171139836), tri(0.2, 0.11485000171139836), tri(0, 0.11485000171139836)); }
      }
      b.items.fill(null);
    }
    if (drop && g.rules.entityDrops) { const st: ItemStack = { id: b.item, count: 1 }; if (b.name) st.name = b.name; sv.entities.spawn(b.x, b.y, b.z, st); }
    if (this.menuBoat === b) { this.menuBoat = null; if (g.ui.screen) g.ui.close(); }
  }

  // ---------------- the player and boats
  /** the boat the view ray meets first within reach (ProjectileUtil.getEntityHitResult), not the one the player sits in */
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { boat: Boat; dist: number } | null {
    let best: Boat | null = null, bd = reach; const p = this.g.player;
    for (const b of this.boats.list) {
      if (b.dead || p.vehicle === b || Math.abs(b.x - ox) > reach + 2 || Math.abs(b.z - oz) > reach + 2) continue;
      const bb = this.boats.box(b), o = [ox, oy, oz], d = [dx, dy, dz]; let t0 = 0, t1 = bd, hit = true;
      for (let a = 0; a < 3 && hit; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < bb[a] || o[a] > bb[a + 3]) hit = false; continue; }
        let ta = (bb[a] - o[a]) / d[a], tb = (bb[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) hit = false;
      }
      if (hit && t0 < bd) { bd = t0; best = b; }
    }
    return best ? { boat: best, dist: bd } : null;
  }
  /** Player.attack on a boat: the hits add up (VehicleEntity.hurtServer) */
  attack(b: Boat) {
    const g = this.g, sv = g.survival, p = g.player;
    let dmg = sv.attribute('attack_damage', 1); const scale = sv.attackStrengthScale(0.5);
    dmg *= 0.2 + scale * scale * 0.8; sv.attackTicker = 0;
    if (!(dmg > 0)) return;
    const full = scale > 0.9, crit = full && p.fallDistance > 0 && !p.onGround && !p.inWater && !p.sprinting && !p.flying;
    if (crit) dmg *= 1.5;
    this.boats.hurt(b, dmg, sv.creative, g.mobs.player, true);
    g.sounds.play(crit ? 'entity.player.attack.crit' : full ? 'entity.player.attack.strong' : 'entity.player.attack.weak', 1, 1, [p.x, p.y, p.z]);
  }
  /**
   * AbstractBoat.interact: in it goes the player, unless sneaking or after it has been three seconds under water;
   * AbstractChestBoat.interact: otherwise (sneaking, or no seat free) its chest opens. True when the click was used.
   */
  interact(b: Boat): boolean {
    const g = this.g, p = g.player, sneaking = g.input.shift, peer = p as unknown as BoatPeer;
    // (Entity.interact first: the leads)
    const lr = this.leashInteract(b); if (lr !== null) return lr;
    if (!sneaking && b.outOfControl < 60 && !p.vehicle && this.boats.startRiding(b, peer)) {
      p.rideStart();
      // Gui.setOverlayMessage("mount.onboard"): how to get out again
      const a = g.uiAssets, key = g.keyLabel(g.options.keys.shift), msg = a.tr('mount.onboard', key);
      g.overlayMessage(msg === 'mount.onboard' ? `Press ${key} to Dismount` : msg);
      return true;
    }
    if (!b.chest) return false;
    if (!sneaking && b.riders.length < this.boats.maxPassengers(b) && !b.eyeInWater) return false;
    this.openChest(b);
    return true;
  }
  /** a chest boat's menu: ChestMenu.threeRows, GameEvent.CONTAINER_OPEN (CONTAINER_CLOSE where the boat is when it shuts) */
  openChest(b: Boat) {
    const g = this.g, sv = g.survival;
    sv.stopDestroy(); this.menuBoat = b;
    g.mobs.angerPiglins(true);
    g.vibes.post('container_open', b.x, b.y, b.z, g.mobs.player);
    const list = { items: b.items!, changed: () => {} };
    g.ui.open(new ChestScreen(g, new ChestMenu(sv.host, [list], () => g.vibes.post('container_close', b.x, b.y, b.z, g.mobs.player)), g.uiAssets.tr('entity.minecraft.' + b.item)));
  }
  /** the inventory key in a chest boat opens its chest (HasCustomInventoryScreen): true when it did */
  openInventory(): boolean { const b = this.riding(); if (!b || !b.chest) return false; this.openChest(b); return true; }
  /** Entity.getPickResult */
  pickItem(b: Boat): string { return b.item; }
  /**
   * BoatItem.use: on what the view meets within reach, the water included, a boat facing the way the player looks (not when
   * the eyes are inside something, nor where the boat would not fit). 1 when it was placed.
   */
  place(held: ItemStack): number {
    const g = this.g, p = g.player, sv = g.survival;
    if (!boatKind(held.id)) return 0;
    const e = p.look(), ey = p.y + p.eyeHeight, h = g.clip(p.x, ey, p.z, e[0], e[1], e[2], g.reach, 'any');
    if (!h) return 0;
    // the eyes inside something that can be picked: nothing happens
    const inside = (bb: number[]) => p.x >= bb[0] && p.x <= bb[3] && ey >= bb[1] && ey <= bb[4] && p.z >= bb[2] && p.z <= bb[5];
    for (const m of g.mobs.list) if (m.alive && Math.abs(m.x - p.x) < 8 && Math.abs(m.z - p.z) < 8 && inside(m.box())) return 0;
    for (const b of this.boats.list) if (!b.dead && inside(this.boats.box(b))) return 0;
    if (g.carts) for (const c of g.carts.carts.list) if (!c.dead && inside(g.carts.carts.box(c))) return 0;
    const b = this.boats.add(held.id, h.px, h.py, h.pz, p.yaw); if (!b) return 0;
    const box = this.boats.box(b);
    if (!this.boats.noCollision(b, box)) { this.boats.list.pop(); return 0; }
    if (held.name) b.name = held.name;
    g.vibes.post('entity_place', h.px, h.py, h.pz, g.mobs.player);
    if (!sv.creative) sv.consumeHeld(1);
    return 1;
  }
  /** BoatDispenseItemBehavior: a boat out in front, on the water there (or over water a block lower); null: thrown out instead */
  dispense(stack: ItemStack, x: number, y: number, z: number, dx: number, dy: number, dz: number): number | null {
    const g = this.g, w = g.world, info = g.info, fx = x + dx, fy = y + dy, fz = z + dz;
    let yo: number;
    if ((info.fluid[w.getState(fx, fy, fz)] & 3) === 1) yo = 1;
    else { if (!(info.flags[w.getState(fx, fy, fz)] & 1) || (info.fluid[w.getState(fx, fy - 1, fz)] & 3) !== 1) return null; yo = 0; }
    const out = 0.5625 + BOAT_WIDTH / 2, yRot = dx === 1 ? 270 : dx === -1 ? 90 : dz === -1 ? 180 : dz === 1 ? 0 : 270;
    const b = this.boats.add(stack.id, x + 0.5 + dx * out, y + 0.5 + dy * 1.125 + yo, z + 0.5 + dz * out, yRot); if (!b) return null;
    if (stack.name) b.name = stack.name;
    stack.count--;
    return 1;
  }
  /** a blast reaches the boats: they break, and what stays is thrown about (VehicleEntity.ignoreExplosion: a mob's blast with mob griefing off spares them) */
  blast(hit: (x: number, y: number, z: number, eyeY: number, bb: number[]) => [number, number, number, number] | null, byMob: boolean) {
    if (byMob && !this.g.rules.mobGriefing) return;
    for (const b of this.boats.list.slice()) {
      if (b.dead) continue;
      const h = hit(b.x, b.y, b.z, b.y + BOAT_HEIGHT, this.boats.box(b)); if (!h) continue;
      this.boats.hurt(b, h[0], false, null);
      if (!b.dead) { b.vx += h[1]; b.vy += h[2]; b.vz += h[3]; }
    }
  }
  /** boats as things a piston pushes */
  *pushed(): Iterable<{ x: number; y: number; z: number; onGround: boolean; box(): number[]; pistonMove(axis: number, amount: number, gameTime: number): void; setVel(axis: number, v: number): void }> {
    const boats = this.boats, g = this.g;
    for (const b of boats.list) {
      if (b.dead) continue;
      yield {
        get x() { return b.x; }, get y() { return b.y; }, get z() { return b.z; }, onGround: b.onGround, box: () => boats.box(b),
        pistonMove: (axis, amount) => {
          const mv = [0, 0, 0]; mv[axis] = amount;
          const r = g.sim.collideBox(boats.box(b), mv[0], mv[1], mv[2]);
          b.x += r[0]; b.y += r[1]; b.z += r[2];
        },
        setVel: (axis, v) => { if (axis === 0) b.vx = v; else if (axis === 1) b.vy = v; else b.vz = v; },
      };
    }
  }
  /** is a block position kept free of placed blocks by a boat (Entity.blocksBuilding) */
  blocks(x: number, y: number, z: number): boolean { for (const b of this.boats.inBox(x, y, z, x + 1, y + 1, z + 1)) { void b; return true; } return false; }

  // ---------------- saving: with the dimension, the mobs in them inside them, the player by a mark
  save(): unknown[] { return this.boats.list.filter((b) => !b.dead).map((b) => this.saveOne(b)); }
  /** one boat as it is saved, with its riders (the player as 'player') */
  saveOne(b: Boat, withPlayer = true): any {
    const p = this.g.player;
    {
      const o: any = { i: b.item, p: [b.x, b.y, b.z], m: [b.vx, b.vy, b.vz], r: b.yRot, f: b.fallDistance };
      if (b.portalCooldown) o.pc = b.portalCooldown;
      if (b.items && b.items.some((s) => s)) o.items = b.items;
      if (b.name) o.n = b.name;
      if (b.fire > 0) o.fire = b.fire;
      if (b.uuid) o.u = b.uuid;
      if (b.leashSave !== undefined) o.leash = b.leashSave;
      const ps: any[] = [];
      for (const r of b.riders) { if (r === (p as unknown as BoatPeer)) { if (withPlayer) ps.push('player'); } else if (r instanceof Mob && r.alive) ps.push(this.g.mobs.saveOne(r)); }
      if (ps.length) o.ps = ps;
      return o;
    }
  }
  /** a boat out of its save at a place, facing and moving so (a trip through a portal), its mob riders aboard */
  restoreOne(o: any, x: number, y: number, z: number, yaw: number, vel: [number, number, number]): Boat | null {
    const b = this.loadOne({ ...o, p: [x, y, z], r: yaw, m: vel, ps: (Array.isArray(o.ps) ? o.ps : []).filter((r: unknown) => r !== 'player') });
    if (b) b.portalCooldown = 300;
    return b;
  }
  /** Entity.startRiding with force: the player into a boat that came through a portal with them */
  seatPlayer(b: Boat) { if (this.boats.startRiding(b, this.g.player as unknown as BoatPeer, true)) { this.g.player.rideStart(); this.boats.positionRiders(b); } }
  /**
   * Entity.handlePortal for the boats: one the player sits in takes the player along (Portals.vehicleTrip); the others go by
   * themselves with their riders (Portals.entityTick)
   */
  portalTick() {
    const g = this.g, p = g.player;
    for (const b of this.boats.list) {
      if (b.dead) continue;
      const box = this.boats.box(b), t = { x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, yaw: b.yRot, width: BOAT_WIDTH, height: BOAT_HEIGHT, box, place: (x: number, y: number, z: number) => { b.x = b.xo = x; b.y = b.yo = y; b.z = b.zo = z; } };
      const gone = () => { for (const r of [...b.riders]) if (r !== (p as unknown as BoatPeer) && r instanceof Mob) { r.removed = true; r.changedDim = true; } b.riders.length = 0; b.dead = true; };
      if (b.riders.includes(p as unknown as BoatPeer)) { g.portals.vehicleTrip(t, 'boat', () => this.saveOne(b, false), () => { this.boats.stopRiding(b, p as unknown as BoatPeer); gone(); }); continue; }
      g.portals.entityTick(t, b.portalCooldown ?? 0, (n) => { b.portalCooldown = n; }, true, 'boat', () => this.saveOne(b, false), gone);
    }
  }
  load(list: unknown) {
    this.clear();
    if (!Array.isArray(list)) return;
    for (const o of list as any[]) this.loadOne(o);
  }
  /** one boat back from its save */
  private loadOne(o: any): Boat | null {
    {
      if (!o || !Array.isArray(o.p)) return null;
      const b = this.boats.add(String(o.i), o.p[0], o.p[1], o.p[2], o.r ?? 0); if (!b) return null;
      if (Array.isArray(o.m)) { b.vx = o.m[0]; b.vy = o.m[1]; b.vz = o.m[2]; }
      b.fallDistance = o.f ?? 0; if (o.n) b.name = o.n; if (o.fire) b.fire = o.fire; if (typeof o.pc === 'number') b.portalCooldown = o.pc;
      if (o.u) b.uuid = o.u;
      if (o.leash !== undefined) { b.leashSave = o.leash; b.leashMom = { v: 0 }; }
      if (b.items && Array.isArray(o.items)) for (let i = 0; i < 27; i++) b.items[i] = o.items[i] ?? null;
      for (const r of Array.isArray(o.ps) ? o.ps : []) {
        if (r === 'player') { this.boats.startRiding(b, this.g.player as unknown as BoatPeer, true); this.g.player.rideStart(); continue; }
        const m = this.g.mobs.restoreSaved(r); if (m) this.boats.startRiding(b, m as unknown as BoatPeer, true);
      }
      this.boats.positionRiders(b);
      return b;
    }
  }
  // ---------------- leads (AbstractBoat is Leashable: the player, a mob, another boat or a knot may hold one)
  /** the boats on the lead of a holder within the 32 blocks around (Leashable.leashableLeashedTo) */
  leashedTo(h: Holder, x: number, y: number, z: number): Boat[] { return this.boats.list.filter((b) => b.leash === h && !b.dead && Math.abs(b.x - x) <= 16 && Math.abs(b.y + BOAT_HEIGHT / 2 - y) <= 16 && Math.abs(b.z - z) <= 16); }
  /** Leashable.leashDistanceTo: from the middle of the boat's box to the middle of the holder's */
  private leashDist(b: Boat, h: HolderInfo): number { return Math.hypot(b.x - h.x, b.y + BOAT_HEIGHT / 2 - (h.y + h.h / 2), b.z - h.z); }
  /** Leashable.canHaveALeashAttachedTo (a boat may always be leashed) */
  canAttach(b: Boat, h: Holder): boolean { return (h as unknown) !== b && this.leashDist(b, this.g.mobs.holderInfo(h)) <= 12; }
  /** Leashable.setLeashedTo: the holder, and how it is saved (the player, a fence position, a mob's or a boat's uuid) */
  setLeash(b: Boat, h: Holder) {
    const old = b.leash as Holder | undefined;
    b.leash = h; b.leashMom ??= { v: 0 };
    b.leashSave = this.g.mobs.holderSave(h);
    if (old instanceof Knot && old !== h) this.g.mobs.knotLeft(old);
  }
  /** Leashable.dropLeash (with a lead item) or removeLeash */
  dropLeash(b: Boat, drop: boolean) {
    const h = b.leash as Holder | undefined; if (!h) return;
    b.leash = undefined; b.leashSave = undefined; if (b.leashMom) b.leashMom.v = 0;
    if (drop) this.g.survival.entities.spawn(b.x, b.y, b.z, { id: 'lead', count: 1 });
    if (h instanceof Knot) this.g.mobs.knotLeft(h);
  }
  /**
   * Leashable.tickLeash for a boat: the saved holder found again (the lead drops after five seconds without it); a holder that
   * is gone drops it; past twelve blocks it snaps, past six it pulls (by the four corners when a happy ghast tows), and it turns
   * with what the lead gives it, slowing down like a turn on the water
   */
  private leashTick(b: Boat) {
    const g = this.g, mobs = g.mobs;
    if (!b.leash) {
      if (b.leashSave === undefined) return;
      const h = mobs.holderFromSave(b.leashSave);
      if (h) this.setLeash(b, h);
      else { if (b.age > 100) { b.leashSave = undefined; g.survival.entities.spawn(b.x, b.y, b.z, { id: 'lead', count: 1 }); } return; }
    }
    const holder = b.leash as Holder, h = mobs.holderInfo(holder);
    // (canInteractWithLevel: the lead drops only with the game rule entity_drops)
    if (h.gone) { this.dropLeash(b, g.rules.entityDrops); return; }
    // HappyGhast.notifyLeashHolder: a harnessed one towing shows its ropes
    if (holder instanceof Mob && holder.def.type === 'happy_ghast') holder.data.ropes = 5;
    const dist = this.leashDist(b, h);
    if (dist > 12) { g.sounds.play('item.lead.break', 1, 1, [h.x, h.y, h.z]); this.dropLeash(b, true); return; }
    if (dist > 6 - h.w - BOAT_WIDTH) {
      const body = { x: b.x, y: b.y, z: b.z, yRot: b.yRot, width: BOAT_WIDTH, height: BOAT_HEIGHT, vx: b.vx, vy: b.vy, vz: b.vz };
      if (elasticPull(body, h, b.leashMom!, 6, !!h.quad)) {
        b.vx = body.vx; b.vy = body.vy; b.vz = body.vz;
        // Entity.checkFallDistanceAccumulation
        if (b.vy > -0.5 && b.fallDistance > 1) b.fallDistance = 1;
      }
    }
    b.yRot = f(b.yRot - b.leashMom!.v);
    // Leashable.angularFriction
    const w = g.world, below = w.getState(Math.floor(b.x), Math.floor(b.y - 0.500001), Math.floor(b.z));
    b.leashMom!.v *= b.onGround ? (g.info.blockData.get(g.blocks.name(below))?.friction ?? 0.6) * f(0.91) : b.inWater || b.inLava ? f(0.8) : f(0.91);
  }
  /**
   * Entity.interact for leads, before the boat's own use: sneaking with things on a lead ties them to the boat; shears cut every
   * lead it has; the player's own lead is taken off again; a lead in the hand puts it on (from whatever held it before)
   */
  private leashInteract(b: Boat): boolean | null {
    const g = this.g, sv = g.survival, held = sv.inv.held, mobs = g.mobs, cy = b.y + BOAT_HEIGHT / 2;
    if (g.input.shift) {
      let any = false;
      for (const o of mobs.leashablesOf('player', b.x, cy, b.z)) if (mobs.canAttachAny(o, b)) { mobs.setLeashAny(o, b); any = true; }
      if (any) { g.vibes.atBlock('entity_action', Math.floor(b.x), Math.floor(b.y), Math.floor(b.z), mobs.player); g.sounds.play('item.lead.tied', 1, 1, [b.x, b.y, b.z]); return true; }
    }
    if (held?.id === 'shears') {
      // Entity.shearOffAllLeashConnections
      const on = mobs.leashablesOf(b, b.x, cy, b.z);
      if (b.leash || on.length) {
        if (b.leash) this.dropLeash(b, true);
        for (const o of on) mobs.dropLeashAny(o, true);
        g.vibes.post('shear', b.x, b.y, b.z, mobs.player);
        g.sounds.play('item.shears.snip', 1, 1, [b.x, b.y, b.z]);
        if (!sv.creative) sv.damageHeld(1);
        return true;
      }
    }
    if (b.leash === 'player') { this.dropLeash(b, !sv.creative); g.vibes.post('entity_interact', b.x, b.y, b.z, mobs.player); g.sounds.play('item.lead.untied', 1, 1, [b.x, b.y, b.z]); return true; }
    if (held?.id === 'lead' && this.canAttach(b, 'player')) {
      if (b.leash) this.dropLeash(b, true);
      this.setLeash(b, 'player');
      g.sounds.play('item.lead.tied', 1, 1, [b.x, b.y, b.z]);
      if (!sv.creative) sv.consumeHeld(1);
      return true;
    }
    return null;
  }
  /** a passenger mob is saved with its boat, not with the other mobs */
  carries(m: Mob): boolean { const v = m.vehicle as Boat | null; return !!v && this.boats.list.includes(v) && !v.dead; }
  clear() { this.boats.clear(); this.menuBoat = null; }
}
/** Mth.wrapDegrees */
function wrap(v: number): number { let d = v % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; }
